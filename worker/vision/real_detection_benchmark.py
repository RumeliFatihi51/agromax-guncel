"""Reproducible, external UAV count benchmark without registering a model."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from time import sleep
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import urlopen

import numpy as np
from PIL import Image
import rasterio
from rasterio.transform import from_bounds
import torch

from provenance import provenance as model_provenance
from rfdetr_small import ARCHITECTURE, TILE
from detection import evaluate_detector, infer_detection, load_samples, train_detection
from imagery import raster_state, sha256

DATASET = "Project-AgML/maize_seedling_msdd_detection"
ROWS = {
    "train": [0, 300, 600, 900, 1200, 1500, 1800],
    "val": [1990, 2100, 2300],
    "test": [2500, 2700, 2850, 3000, 3150],
}
EXTENDED_ROWS = {
    "train": [0, 150, 300, 450, 600, 750, 900, 1050, 1200, 1350, 1500, 1650, 1800],
    "val": [1900, 1990, 2050, 2200, 2300],
    "test": [2400, 2550, 2750, 2900, 3050, 3100],
}


def read_url(url):
    for attempt in range(4):
        try:
            with urlopen(url, timeout=45) as response:
                return response.read()
        except HTTPError as error:
            if error.code not in (429, 502, 503) or attempt == 3:
                raise
            retry = error.headers.get("Retry-After", "")
            sleep(min(90, int(retry)) if retry.isdigit() else 10 * (attempt+1))


def download(index, dataset=DATASET):
    cache = Path("data/vision-public-rows") / dataset.replace("/", "-") / str(index)
    metadata = cache / "row.json"
    picture = cache / "rgb-image.bin"
    if metadata.is_file() and picture.is_file():
        return index, json.loads(metadata.read_text("utf-8")), Image.open(picture).convert("RGB")
    query = urlencode(dict(dataset=dataset, config="default", split="train", offset=index, length=1))
    row = json.loads(read_url("https://datasets-server.huggingface.co/rows?" + query))["rows"][0]["row"]
    raw = read_url(row["image"].pop("src"))
    image = Image.open(io.BytesIO(raw)).convert("RGB")
    cache.mkdir(parents=True, exist_ok=True)
    picture.write_bytes(raw)
    metadata.write_text(json.dumps(row), encoding="utf-8")
    return index, row, image


def prepare(root, index, row, image, crop_width=None):
    # These coordinates carry image-space annotations through the standard
    # raster/label path. They do not identify the source plot.
    bounds = (27.4, 38.5, 27.402, 38.502)
    transform = from_bounds(*bounds, TILE, TILE)

    def rectangle(left, top, right, bottom):
        points = [(left, top), (right, top), (right, bottom), (left, bottom), (left, top)]
        return {"type": "Polygon", "coordinates": [[transform * point for point in points]]}

    def feature(geometry, label):
        return {"type": "Feature", "geometry": geometry, "properties": {"class": label}}

    parcel = rectangle(0, 0, TILE, TILE)
    features = [feature(parcel, "reviewed")]
    clusters = multiple = 0
    crop_w = min(crop_width or image.width, image.width)
    crop_h = min(crop_width or image.height, image.height)
    offset_x, offset_y = (image.width - crop_w)//2, (image.height - crop_h)//2
    for (x, y, width, height), category in zip(row["objects"]["bbox"], row["objects"]["categories"], strict=True):
        left, top = max(0, (x-offset_x)*TILE/crop_w), max(0, (y-offset_y)*TILE/crop_h)
        right = min(TILE, (x+width-offset_x)*TILE/crop_w)
        bottom = min(TILE, (y+height-offset_y)*TILE/crop_h)
        if right-left >= 2 and bottom-top >= 2:
            features.append(feature(rectangle(left, top, right, bottom), "object"))
            clusters += 1
            multiple += int(category != 0)
    path = root / f"{index}.tif"
    crop = image.crop((offset_x, offset_y, offset_x+crop_w, offset_y+crop_h))
    rgb = np.moveaxis(np.asarray(crop.resize((TILE, TILE), Image.Resampling.BILINEAR)), -1, 0)
    with rasterio.open(path, "w", driver="GTiff", crs="EPSG:4326", width=TILE, height=TILE,
                       transform=transform, count=3, dtype="uint8") as dst:
        dst.write(rgb)
    split = "validation" if row["split"] == "val" else row["split"]
    return {"split": split, "fieldId": row["source_video"], "parcel": parcel,
            "image": {"key": path.name, "sha256": sha256(path)}, "features": features}, {
        "index": index, "split": row["split"], "video": row["source_video"],
        "date": row["flight_date"], "objectLabels": clusters, "clusterLabels": multiple,
        "sourceCrop": [offset_x, offset_y, crop_w, crop_h],
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("report", type=Path)
    parser.add_argument("--epochs", type=int)
    parser.add_argument("--extended", action="store_true")
    parser.add_argument("--detail", action="store_true")
    parser.add_argument("--artifacts", type=Path)
    parser.add_argument("--reuse", type=Path)
    parser.add_argument("--full-frame-test", action="store_true")
    parser.add_argument("--multiscale", action="store_true")
    args = parser.parse_args()
    torch.set_num_threads(5)
    partitions = EXTENDED_ROWS if args.extended else ROWS
    epochs = args.epochs or (16 if args.multiscale else 20 if args.detail else 16 if args.extended else 3)
    expected = {index: split for split, indices in partitions.items() for index in indices}
    with TemporaryDirectory(prefix="agromax-msdd-") as name, ThreadPoolExecutor(max_workers=2) as pool:
        root = Path(name).resolve()
        samples, evidence = [], []
        for index, row, image in pool.map(download, expected):
            if row["split"] != expected[index]:
                raise RuntimeError(f"Published split mismatch at row {index}: {row['split']}")
            detail = args.detail and not (args.full_frame_test and row["split"] == "test")
            sample, provenance = prepare(root, index, row, image, crop_width=1024 if detail else None)
            samples.append(sample)
            evidence.append(provenance)
            if args.multiscale and row["split"] == "train":
                detailed, crop_provenance = prepare(root, f"{index}-detail", row, image, crop_width=1024)
                samples.append(detailed)
                evidence.append(crop_provenance)
        groups = {split: {row["video"] for row in evidence if row["split"] == split} for split in partitions}
        if sum(map(len, groups.values())) != len(set.union(*groups.values())):
            raise RuntimeError("Source video found across splits")
        folder = root / "model"
        folder.mkdir()
        manifest = {"samples": samples, "epochs": epochs, "seed": 42}
        if args.reuse:
            from shutil import copyfile
            copyfile(args.reuse / "model.onnx", folder / "model.onnx")
            result = evaluate_detector(load_samples(manifest, root), root, folder, None)
        else:
            result = train_detection(manifest, root, folder)
        sample = samples[-1]
        rgb, valid, meta = raster_state(root / sample["image"]["key"], sample["parcel"])
        metrics = infer_detection(rgb, valid, meta, root, folder, {
            "threshold": result["threshold"],
            "modelMetadata": model_provenance(ARCHITECTURE, folder / "model.onnx"),
            "files": {"model.onnx": {"key": "model/model.onnx", "sha256": sha256(folder / "model.onnx")}},
        })
        report = {"dataset": DATASET, "scope": "Annotated objects per resized UAV image. Double or triple "
                  "seedling boxes count as one labeled object. Not physical individual stand count.",
                  "samples": evidence, "epochs": epochs, "trainingAndEvaluation": result,
                  "testImageInference": {"sample": evidence[-1]["index"], "count": metrics["count"],
                                         "device": metrics["device"], "accelerator": metrics["accelerator"]}}
        if args.artifacts:
            from shutil import copyfile
            args.artifacts.mkdir(parents=True, exist_ok=True)
            report["artifacts"] = {}
            for filename in ("model.safetensors", "model.onnx"):
                target = args.artifacts / filename
                copyfile(folder / filename, target)
                report["artifacts"][filename] = sha256(target)
        args.report.write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(json.dumps(report), flush=True)


if __name__ == "__main__":
    main()
