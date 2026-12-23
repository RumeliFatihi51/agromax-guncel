"""YOLO11m object detection and independent COCO-style IoU sweep for one task."""
from pathlib import Path
import os
import time
import tempfile

import numpy as np
from PIL import Image
import rasterio
from rasterio.features import geometry_mask
from rasterio.warp import transform_geom
import torch

from dino import profile, torch_device
from imagery import outputs, raster_state, sha256
from model import inference, verified

TILE = 512
STRIDE = 384
BOUND = 4000


def target_boxes(rgb, review, meta, features):
    inv = ~meta["transform"]
    boxes = []
    for feature in features:
        if feature["properties"]["class"] != "object":
            continue
        shape = transform_geom("EPSG:4326", meta["crs"], feature["geometry"])
        vertices = [inv * tuple(point) for point in shape["coordinates"][0]]
        xs, ys = zip(*vertices)
        rect = np.array([min(xs), min(ys), max(xs), max(ys)])
        bounds = np.array([rgb.shape[2], rgb.shape[1]] * 2)
        if np.any(rect < -1e-5) or np.any(rect > bounds + 1e-5):
            raise ValueError("Nesne kutusu sahne sınırı içinde en az iki piksel olmalı.")
        rect = np.clip(rect, 0, bounds)
        if np.any(rect[2:] - rect[:2] < 2 - 1e-5):
            raise ValueError("Nesne kutusu sahne sınırı içinde en az iki piksel olmalı.")
        xc, yc = map(int, (rect[:2]+rect[2:])/2)
        if not review[yc, xc]:
            raise ValueError("Nesne kutusu incelenen geçerli alan içinde olmalı.")
        boxes.append(rect)
    if len(boxes) > BOUND:
        raise ValueError("Nesne sayısı pilot iş sınırını aştı.")
    return np.asarray(boxes).reshape(-1, 4)


def tiles(rgb):
    height, width = rgb.shape[1:]

    def offsets(length):
        last = max(0, length - TILE)
        return [*range(0, last, STRIDE), last]

    for y in offsets(height):
        for x in offsets(width):
            h, w = min(height-y, TILE), min(width-x, TILE)
            local = np.zeros((3, TILE, TILE), dtype=np.uint8)
            local[:, :h, :w] = rgb[:, y:y+h, x:x+w]
            yield x, y, w, h, local


def iou(box, boxes):
    size = np.maximum(np.minimum(boxes[:, 2:], box[2:]) - np.maximum(boxes[:, :2], box[:2]), 0).prod(axis=1)
    union = (box[2:]-box[:2]).prod() + (boxes[:, 2:]-boxes[:, :2]).prod(axis=1) - size
    return size / np.maximum(union, 1e-6)


def predict_boxes(rgb, valid, session):
    detected = []
    input_name = session.get_inputs()[0].name
    for x, y, w, h, local in tiles(rgb):
        prediction = session.run(None, {input_name: local[None].astype(np.float32)/255})[0][0].T
        if prediction.shape[1] != 5:
            raise ValueError("YOLO11m başlığı bir sınıf içermeli.")
        for cx, cy, width, height, score in prediction[prediction[:, 4] >= .01]:
            if 0 <= cx < w and 0 <= cy < h and valid[y+int(cy), x+int(cx)]:
                detected.append([max(0,x+cx-width/2), max(0,y+cy-height/2),
                                 min(rgb.shape[2],x+cx+width/2), min(rgb.shape[1],y+cy+height/2), score])
    pending = np.asarray(sorted(detected, key=lambda box: box[4], reverse=True)[:BOUND]).reshape(-1, 5)
    keep = []
    while len(pending) and len(keep) < BOUND:
        best, pending = pending[0], pending[1:]
        keep.append(best)
        pending = pending[iou(best[:4], pending[:, :4]) <= .5]
    return np.asarray(keep).reshape(-1, 5)


def detection_metrics(rows, threshold):
    truth_count = sum(len(labels) for labels, _ in rows)
    order = sorted([(float(box[4]), i, box[:4]) for i, (_, prediction) in enumerate(rows) for box in prediction],
                   key=lambda row: row[0], reverse=True)
    ap = []
    threshold_stats = None
    for gate in np.arange(.50, .951, .05):
        used = [set() for _ in rows]
        matches = []
        for score, image, box in order:
            truth = rows[image][0]
            candidates = iou(box, truth)
            for assigned in used[image]:
                candidates[assigned] = -1
            match = bool(len(candidates) and candidates.max() >= gate)
            if match:
                used[image].add(int(candidates.argmax()))
            matches.append(match)
        tp = np.cumsum(matches, dtype=np.int64)
        recall = tp / max(truth_count, 1)
        precision = tp / np.arange(1, len(matches)+1)
        ap.append(float(np.mean([precision[recall >= r].max(initial=0) for r in np.linspace(0, 1, 101)])))
        if threshold_stats is None:
            kept = sum(score >= threshold for score, _, _ in order)
            hits = int(matches[:kept].count(True))
            threshold_stats = (hits, kept)
    hits, kept = threshold_stats
    errors = [abs(len(truth) - np.count_nonzero(prediction[:,4] >= threshold)) for truth, prediction in rows]
    return {"map": float(np.mean(ap)), "map50": ap[0], "mae": float(np.mean(errors)),
            "precision": hits/max(1,kept), "recall": hits/max(1,truth_count), "truthCount": truth_count,
            "falsePositives": kept-hits, "imageCount": len(rows)}


def make_yolo_data(directory, samples):
    expected = {"train": 0, "validation": 0}
    for split in ("train", "validation"):
        for group in ("images", "labels"):
            (directory / group / split).mkdir(parents=True)
    for split, rgb, review, truth, _ in samples:
        if split == "test":
            continue
        for x, y, w, h, local in tiles(rgb):
            inspected = review[y:y+h,x:x+w]
            # Supervise visible portions of labels at tile boundaries. Dense
            # stands can intersect every edge and still contain valid labels.
            clipped = np.clip(truth, [x, y, x, y], [x+w, y+h, x+w, y+h])
            visible = ((clipped[:, 2:] - clipped[:, :2]) >= 2).all(axis=1)
            # The reviewed footprint is explicit. Mask out unreviewed pixels.
            local[:, :h, :w][:, ~inspected] = 0
            if np.count_nonzero(inspected) < 32:
                continue
            index = expected[split]
            expected[split] += 1
            Image.fromarray(np.moveaxis(local, 0, -1)).save(directory/"images"/split/f"{index}.png")
            encoded = [f"0 {((a+c)/2-x)/TILE} {((b+d)/2-y)/TILE} {(c-a)/TILE} {(d-b)/TILE}"
                       for a, b, c, d in clipped[visible]]
            (directory/"labels"/split/f"{index}.txt").write_text("\n".join(encoded), encoding="ascii")
    if not all(expected.values()):
        raise ValueError("YOLO eğitim ve doğrulama döşemesi bulunamadı.")
    path = directory / "dataset.yaml"
    path.write_text(f"path: {directory.as_posix()}\ntrain: images/train\nval: images/validation\nnames: [target]\n", encoding="utf-8")
    return path


def load_samples(manifest, root):
    samples = []
    total_pixels = 0
    for entry in manifest["samples"]:
        rgb, _, meta = raster_state(verified(root, entry["image"]), entry["parcel"])
        reviewed = [transform_geom("EPSG:4326", meta["crs"], f["geometry"]) for f in entry["features"] if f["properties"]["class"] == "reviewed"]
        review = geometry_mask(reviewed, rgb.shape[1:], meta["transform"], invert=True)
        review &= np.any(rgb, axis=0)
        total_pixels += review.size
        if total_pixels > 12_000_000:
            raise ValueError("YOLO eğitiminde en fazla 12 milyon kaynak pikseli işlenebilir.")
        boxes = target_boxes(rgb, review, meta, entry["features"])
        samples.append((entry["split"], rgb, review, boxes, entry["fieldId"]))
    if any(not sum(len(truth) for split, _, _, truth, _ in samples if split == group) for group in ("train","validation","test")):
        raise ValueError("Her veri bölümünde etiketli nesne gerekli.")
    return samples


def train_detection(manifest, root, folder):
    from ultralytics import YOLO
    started = time.perf_counter()
    device = torch_device()
    samples = load_samples(manifest, root)
    previous = manifest.get("base")
    source = verified(root, previous["files"]["model.pt"]) if previous else Path(os.environ.get("AGROMAX_YOLO11M", ""))
    if not source.is_file() or (not previous and sha256(source) != os.environ.get("AGROMAX_YOLO11M_SHA256", "")):
        raise ValueError("YOLO11m için doğrulanmış ağırlık dosyası gerekli.")
    with tempfile.TemporaryDirectory(prefix="agromax-yolo-") as folder_name:
        import shutil
        scratch = Path(folder_name)
        model = YOLO(str(source))
        model.train(data=str(make_yolo_data(scratch, samples)), epochs=manifest["epochs"], imgsz=TILE,
                    batch=1 if device.type=="cuda" else 2, workers=0, device=0 if device.type=="cuda" else "cpu", freeze=10,
                    amp=device.type=="cuda", plots=False, project=str(scratch), name="run", seed=manifest["seed"],
                    nbs=4, optimizer="AdamW", lr0=.001, warmup_epochs=0, mosaic=.25,
                    patience=0, verbose=False)
        shutil.copyfile(model.trainer.best, folder/"model.pt")
        trained = YOLO(str(folder/"model.pt"))
        trained.export(format="onnx", imgsz=TILE, opset=17, dynamic=False, simplify=False, device="cpu")
    result = evaluate_detector(samples, root, folder, previous)
    return {**result, "accelerator":profile(device), "durationMs":round((time.perf_counter()-started)*1000)}


def evaluate_detector(samples, root, folder, previous):
    session = inference(folder/"model.onnx")
    measurements = [(split, field, truth, predict_boxes(rgb, review, session))
                    for split, rgb, review, truth, field in samples if split != "train"]
    val = [(truth, pred) for split, _, truth, pred in measurements if split == "validation"]
    def calibration_rank(threshold):
        metrics = detection_metrics(val, threshold)
        precision, recall = metrics["precision"], metrics["recall"]
        f1 = 2 * precision * recall / max(precision + recall, 1e-6)
        return (precision >= .60 and recall >= .60, f1, -metrics["mae"])

    threshold = max(map(float, np.arange(.10, .651, .05)), key=calibration_rank)
    prior = inference(verified(root, previous["files"]["model.onnx"])) if previous else None
    base_rows = [(truth,predict_boxes(rgb,review,prior) if prior else np.empty((0,5))) for split,rgb,review,truth,_ in samples if split=="test"]
    test = [(truth,pred) for split,_,truth,pred in measurements if split=="test"]
    per_field = [{"fieldId": field, "candidate": detection_metrics([(truth,pred)], threshold)}
                 for split,field,truth,pred in measurements if split=="test"]
    return {"architecture":"yolo11m", "threshold":threshold, "candidate":detection_metrics(test,threshold),
            "validation":detection_metrics(val,threshold),
            "baseline":detection_metrics(base_rows,previous["threshold"] if previous else threshold),
            "testFields":per_field, "baselineKind":"previous-model" if previous else "zero-count"}


def infer_detection(rgb, valid, meta, root, folder, model):
    import json
    import threading
    import onnxruntime as ort
    meter = None
    readings = []
    sample_thread = None
    stop = threading.Event()
    if "DmlExecutionProvider" in ort.get_available_providers():
        from dxgi_meter import Meter
        meter = Meter()
        def sample():
            while not stop.wait(.015):
                try:
                    readings.append(meter.sample())
                except RuntimeError:
                    break
        sample_thread = threading.Thread(target=sample)
        sample_thread.start()
    try:
        session = inference(verified(root,model["files"]["model.onnx"]), prefer_gpu=True)
        prediction = predict_boxes(rgb, valid, session)
        if meter:
            readings.append(meter.sample())
    finally:
        stop.set()
        if sample_thread:
            sample_thread.join()
        if meter:
            meter.close()
    acceleration = {"device": meter.name if meter else "CPU", "peakDeviceBytes": max((v[0] for v in readings),default=None),
                    "peakAllocatedBytes": None, "sampled": True}
    selected = prediction[prediction[:,4] >= model["threshold"]]
    features = []
    scores = np.zeros(valid.shape,dtype=np.float32)
    for x,y,xx,yy,score in selected:
        coordinates = [meta["transform"] * point for point in [(x,y),(xx,y),(xx,yy),(x,yy),(x,y)]]
        shape = transform_geom(meta["crs"],"EPSG:4326",{"type":"Polygon","coordinates":[coordinates]})
        features.append({"type":"Feature","geometry":shape,"properties":{"class":"object","score":float(score)}})
        scores[int(y):int(np.ceil(yy)),int(x):int(np.ceil(xx))] = 1
    result=outputs(folder,scores,valid,meta,.5)
    (folder/"findings.geojson").write_text(json.dumps({"type":"FeatureCollection","features":features[:300]}),encoding="utf-8")
    return {**result,"regions":len(features),"mappedRegions":min(300,len(features)),"count":len(features),"tile":TILE,"device":session.get_providers()[0],"accelerator":acceleration}
