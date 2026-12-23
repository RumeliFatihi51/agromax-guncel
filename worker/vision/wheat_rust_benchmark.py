"""NWRD ground-level wheat stripe rust experiment using the author's test set."""
import argparse
from hashlib import sha256 as digest
from io import RawIOBase
from io import BytesIO
import json
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

import numpy as np
from PIL import Image, ImageOps
import requests
import torch

from dino import Encoder, SIZE, SpatialHead, pixel_input, spatial_loss, torch_device
from dino_tasks import threshold_gate
from imagery import sha256
from model import combine, counts

NWRD_URL = "https://zenodo.org/api/records/21672928/files/NWRD.zip/content"
NWRD_SIZE = 608898312
NWRD_PUBLISHED_MD5 = "7b9193efebe1ed8c60b10c9f05d11e14"


class NwrdArchive(RawIOBase):
    """Read only the published ZIP directory and selected ZIP members."""
    def __init__(self):
        self.position = 0
        self.http = requests.Session()
        self.cache_at = 0
        self.cache = b""

    def seekable(self):
        return True

    def tell(self):
        return self.position

    def seek(self, cursor, origin=0):
        self.position = (0, self.position, NWRD_SIZE)[origin] + cursor
        return self.position

    def read(self, count=-1):
        if count < 0:
            count = NWRD_SIZE - self.position
        end = min(NWRD_SIZE, self.position + count) - 1
        if end < self.position:
            return b""
        start = self.position
        self.position = end + 1
        cached = self.cache[start-self.cache_at:end+1-self.cache_at] if self.cache_at <= start < self.cache_at + len(self.cache) else b""
        if len(cached) == end - start + 1:
            return cached
        start += len(cached)
        request_end = min(NWRD_SIZE - 1, max(end, start + 65535))
        wanted = f"bytes {start}-{request_end}/{NWRD_SIZE}"
        with self.http.get(NWRD_URL, headers={"Range": f"bytes={start}-{request_end}"}, timeout=40, stream=True) as reply:
            if reply.status_code != 206 or reply.headers.get("Content-Range") != wanted:
                raise OSError("NWRD provider did not return the requested archive bytes")
            value = reply.content
        if len(value) != request_end - start + 1:
            raise OSError("NWRD archive range is incomplete")
        self.cache_at, self.cache = start, value
        return cached + value[:end-start+1]

    def close(self):
        self.http.close()
        super().close()


def pairs(archive):
    folders = {"train": {}, "test": {}}
    for file in archive.namelist():
        name = PurePosixPath(file)
        if not name.suffix.lower() in (".jpg", ".jpeg", ".png") or len(name.parts) < 3:
            continue
        split, folder = name.parts[-3:-1]
        if split.lower() not in folders or folder.lower() not in ("images", "masks"):
            continue
        folders[split.lower()].setdefault(name.stem, {})[folder.lower()] = file
    for part in folders.values():
        if not part or any(set(item) != {"images", "masks"} for item in part.values()):
            raise ValueError("NWRD does not contain complete image/mask pairs")
    if set(folders["train"]) & set(folders["test"]):
        raise ValueError("The NWRD image identifier appears in both splits")
    return folders


def read(archive, record):
    raw = archive.read(record["images"])
    image = Image.open(BytesIO(raw))
    mask = Image.open(BytesIO(archive.read(record["masks"]))).convert("L")
    if image.size != mask.size:
        image = ImageOps.exif_transpose(image)
    if image.size != mask.size:
        return None
    rgb = np.asarray(image.convert("RGB").resize((SIZE, SIZE), Image.Resampling.BILINEAR)).transpose(2, 0, 1)
    truth = np.asarray(mask.resize((SIZE, SIZE), Image.Resampling.NEAREST))
    return rgb, (truth > 0).astype(np.uint8), digest(raw).hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("data", type=Path)
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    torch.set_num_threads(4)
    torch.manual_seed(65)
    complete = args.data.is_file() and args.data.stat().st_size == NWRD_SIZE
    with (
        (args.data.open("rb") if complete else NwrdArchive()) as file,
        ZipFile(file) as archive,
        Encoder("dinov2-large", torch_device(), prefer_directml=True) as encoder,
    ):
        folders = pairs(archive)
        sampled = sorted(folders["train"], key=lambda key: digest(key.encode()).hexdigest())
        subsets = {"train": (folders["train"], sampled[:10]), "validation": (folders["train"], sampled[10:14]),
                   "test": (folders["test"], sorted(folders["test"]))}
        examples, hashes, excluded = {}, set(), []
        for split, (folder, keys) in subsets.items():
            examples[split] = []
            for key in keys:
                example = read(archive, folder[key])
                if example is None:
                    excluded.append({"split": split, "sourceId": key, "reason": "Image and mask dimensions differ after EXIF check"})
                    continue
                image, truth, checksum = example
                if checksum in hashes:
                    raise ValueError("NWRD contains identical source images")
                hashes.add(checksum)
                examples[split].append((key, encoder.features(image), pixel_input(image), truth))
            print(f"{split}: {len(examples[split])}/{len(keys)} paired images", flush=True)
            if len(examples[split]) < 3:
                raise ValueError(f"Insufficient matched NWRD images in {split} split")
        model = SpatialHead(encoder.channels)
        optimizer = torch.optim.AdamW(model.parameters(), lr=.002)
        for _ in range(12):
            for _, features, rgb, labels in examples["train"]:
                optimizer.zero_grad()
                logits = model(features, rgb)[0,0]
                loss = spatial_loss(logits, torch.from_numpy(labels).float())
                loss.backward()
                optimizer.step()
        with torch.inference_mode():
            def scores(split):
                return [(key, model(features, rgb)[0,0].sigmoid().numpy(), truth)
                        for key, features, rgb, truth in examples[split]]

            validation = scores("validation")
            threshold = float(threshold_gate(tuple(np.arange(.15,.86,.05)), [(a,b) for _,a,b in validation]))
            measured = [{"sourceId": key, **counts(a, b, threshold)} for key,a,b in scores("test")]
        report = {"task": "disease", "dataset": "NWRD", "publishedArchiveMd5": NWRD_PUBLISHED_MD5,
                  "datasetSha256": sha256(args.data) if complete else None,
                  "capture": "Ground-level RGB wheat stripe rust, author test split. No aerial/site-generalization proof.",
                  "threshold": threshold, "trainCount": len(examples["train"]),
                  "validationCount": len(examples["validation"]), "testCount": len(measured),
                  "metrics": combine(measured), "perImage": measured, "excluded": excluded,
                  "accelerator": encoder.measurements()}
    args.report.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report["metrics"]), flush=True)


if __name__ == "__main__":
    main()
