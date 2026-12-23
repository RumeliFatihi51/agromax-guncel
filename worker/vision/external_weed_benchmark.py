"""Independent, frozen AgroMax weed-head test on WeedsGalore maize UAV scenes."""
import argparse
from collections import defaultdict
from io import BytesIO
import json
from pathlib import Path

import numpy as np
from PIL import Image
import pyarrow.parquet as pq
import torch

from dino import Encoder, SIZE, pixel_input, torch_device
from imagery import sha256
from model import combine, counts, inference


def read_images(path):
    scenes = defaultdict(dict)
    reference = {}
    for batch in pq.ParquetFile(path).iter_batches(batch_size=12):
        for row in batch.to_pylist():
            if row["split"] != "test" or row["band"] not in "RGB":
                continue
            scene = Path(row["mask"]["path"]).stem
            band = row["band"]
            if Path(row["image"]["path"]).stem != f"{scene}_{band}" or band in scenes[scene]:
                raise ValueError("Ambiguous RGB source scene")
            scenes[scene][band] = np.asarray(Image.open(BytesIO(row["image"]["bytes"])))
            mask = np.asarray(Image.open(BytesIO(row["mask"]["bytes"])))
            if scene in reference and not np.array_equal(reference[scene],mask):
                raise ValueError("Conflicting labels between RGB channels")
            reference[scene] = mask
    for name, bands in sorted(scenes.items()):
        if set(bands) != set("RGB"):
            raise ValueError(f"Missing RGB band for {name}")
        rgb = np.stack([bands[band] for band in "RGB"], axis=-1).astype(np.float32)
        floor, ceiling = np.quantile(rgb, [.01, .995])
        rgb = np.rint(np.clip((rgb-floor) / max(1, ceiling-floor),0,1)*255).astype(np.uint8)
        image = np.asarray(Image.fromarray(rgb).resize((SIZE, SIZE), Image.Resampling.BILINEAR)).transpose(2,0,1)
        labels = Image.fromarray((reference[name] > 1).astype(np.uint8))
        yield name, image, np.asarray(labels.resize((SIZE,SIZE), Image.Resampling.NEAREST))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("data", type=Path)
    parser.add_argument("candidate_report", type=Path)
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    torch.set_num_threads(4)
    published = json.loads(args.candidate_report.read_text(encoding="utf-8"))
    head = args.candidate_report.with_suffix(".onnx")
    threshold = published["threshold"]
    session = inference(head)
    observations = []
    with Encoder("dinov2-large", torch_device(), prefer_directml=True) as encoder:
        for name, image, labels in read_images(args.data):
            logits = session.run(["score"], {"tokens": encoder.features(image).numpy(),
                "rgb": pixel_input(image).numpy()})[0][0,0]
            observations.append({"sceneId": name, **counts(logits, labels, threshold)})
        if not observations:
            raise ValueError("No labeled test imagery")
        result = {"dataset": "Project-AgML/WeedsGalore_maize_segmentation", "datasetSha256": sha256(args.data),
            "candidateSha256": sha256(head), "thresholdFromOtherDataset": threshold,
            "sourceSplit": "test", "observationCount": len(observations),
            "rgbPreparation": "Matched source bands, joint 1–99.5 percentile stretch, resized to 512",
            "metrics": combine(observations), "hardware": encoder.measurements(), "perScene": observations}
    args.report.write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps({key:value for key,value in result.items() if key != "perScene"}), flush=True)


if __name__ == "__main__":
    main()
