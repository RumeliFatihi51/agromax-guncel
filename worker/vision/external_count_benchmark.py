"""Frozen MSDD emergence candidate on a separate USDA MatchPlant UAV dataset."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from detection import detection_metrics, predict_boxes, target_boxes
from imagery import raster_state, sha256
from model import inference
from real_detection_benchmark import download, prepare

SOURCE = "Project-AgML/maize_individual_detection"
ROWS = (0, 4, 8, 12, 16, 20, 24)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("model", type=Path)
    parser.add_argument("calibration", type=Path)
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    threshold = json.loads(args.calibration.read_text(encoding="utf-8"))["trainingAndEvaluation"]["threshold"]
    session = inference(args.model)
    evaluated, sources = [], []
    with TemporaryDirectory(prefix="agromax-matchplant-") as scratch, ThreadPoolExecutor(max_workers=3) as pool:
        for idx, row, image in pool.map(lambda i: download(i, SOURCE), ROWS):
            row.update(split="test", source_video=str(idx), flight_date=None)
            sample, provenance = prepare(Path(scratch), idx, row, image, crop_width=1536)
            rgb, valid, meta = raster_state(Path(scratch) / sample["image"]["key"], sample["parcel"])
            labels = target_boxes(rgb, valid, meta, sample["features"])
            predictions = predict_boxes(rgb, valid, session)
            evaluated.append((labels, predictions))
            sources.append({**provenance, "metrics": detection_metrics([(labels,predictions)], threshold)})
    result = {"dataset": SOURCE, "weightsSha256": sha256(args.model), "thresholdFromMSDD": threshold,
              "evaluation": "Fixed center windows, no fitting on MatchPlant. Single-plant bounding box labels.",
              "imageCount": len(sources), "metrics": detection_metrics(evaluated, threshold), "perImage": sources}
    args.report.write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(result["metrics"]), flush=True)


if __name__ == "__main__":
    main()
