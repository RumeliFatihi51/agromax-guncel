"""RF-DETR Small object detection and independent COCO-style IoU sweep for one task."""
from pathlib import Path
from math import ceil
import json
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
from provenance import provenance, validate_model
from rfdetr_small import ARCHITECTURE, TILE, fit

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


def detector_input(rgb):
    mean = np.array([.485, .456, .406], dtype=np.float32)[None, :, None, None]
    std = np.array([.229, .224, .225], dtype=np.float32)[None, :, None, None]
    return (rgb[None].astype(np.float32) / 255 - mean) / std


def predict_boxes(rgb, valid, session):
    detected = []

    for x, y, w, h, local in tiles(rgb):
        boxes, scores = session.run(["boxes", "scores"], {"pixels": detector_input(local)})
        if boxes.ndim != 3 or boxes.shape[0] != 1 or boxes.shape[-1] != 4 or scores.shape != (*boxes.shape[:2], 1):
            raise ValueError("RF-DETR tek sınıf çıktı şeması geçersiz.")
        prediction = np.concatenate((boxes[0] * TILE, scores[0]), axis=1)
        if not np.isfinite(prediction).all():
            raise ValueError("RF-DETR sonlu olmayan tahmin üretti.")
        for cx, cy, width, height, score in prediction[prediction[:, 4] >= .01]:
            if width > 0 and height > 0 and 0 <= cx < w and 0 <= cy < h and valid[y+int(cy), x+int(cx)]:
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


def make_coco_data(directory, samples):
    for split, partition in (("train", "train"), ("validation", "valid")):
        target = directory / partition
        target.mkdir(parents=True)
        images, annotations = [], []
        for group, rgb, review, truth, _ in samples:
            if group != split:
                continue
            for x, y, w, h, local in tiles(rgb):
                inspected = review[y:y+h, x:x+w]
                if np.count_nonzero(inspected) < 32:
                    continue
                clipped = np.clip(truth, [x, y, x, y], [x+w, y+h, x+w, y+h])
                visible = ((clipped[:, 2:] - clipped[:, :2]) >= 2).all(axis=1)
                local[:, :h, :w][:, ~inspected] = 0
                index = len(images)
                filename = f"{index}.png"
                Image.fromarray(np.moveaxis(local, 0, -1)).save(target / filename)
                images.append({"id": index, "file_name": filename, "width": TILE, "height": TILE})
                for a, b, c, d in clipped[visible]:
                    width, height = float(c-a), float(d-b)
                    annotations.append({"id": len(annotations)+1, "image_id": index, "category_id": 1,
                                        "bbox": [float(a-x), float(b-y), width, height],
                                        "area": width*height, "iscrowd": 0})
        if not images or not annotations:
            raise ValueError("Eğitim ve doğrulama için etiketli RF-DETR döşemeleri gerekli.")
        (target / "_annotations.coco.json").write_text(json.dumps({
            "info": {}, "images": images, "annotations": annotations,
            "categories": [{"id": 1, "name": "target", "supercategory": "target"}],
        }), encoding="utf-8")
    return directory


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
            raise ValueError("RF-DETR eğitiminde en fazla 12 milyon kaynak pikseli işlenebilir.")
        boxes = target_boxes(rgb, review, meta, entry["features"])
        samples.append((entry["split"], rgb, review, boxes, entry["fieldId"]))
    if any(not sum(len(truth) for split, _, _, truth, _ in samples if split == group) for group in ("train","validation","test")):
        raise ValueError("Her veri bölümünde etiketli nesne gerekli.")
    return samples


def train_samples(samples, folder, *, epochs, seed, previous=None, root=None, batch_size=2, lr=.0003):
    started = time.perf_counter()
    device = torch_device()
    checkpoint = None
    if previous:
        validate_model(previous.get("modelMetadata", {}), verified(root, previous["files"]["model.onnx"]))
        checkpoint = verified(root, previous["files"]["model.safetensors"])
    with tempfile.TemporaryDirectory(prefix="agromax-rfdetr-") as folder_name:
        scratch = Path(folder_name)
        data = make_coco_data(scratch / "dataset", samples)
        delta = fit(data, folder, scratch, epochs=epochs, seed=seed, device=device, previous=checkpoint, batch_size=batch_size, lr=lr)
    if device.type == "cuda":
        torch.cuda.empty_cache()
    result = evaluate_detector(samples, root, folder, previous)
    onnx = folder / "model.onnx"
    import onnxruntime as ort
    details = {"status": "unavailable"}
    min_vram = 0
    if "DmlExecutionProvider" in ort.get_available_providers():
        from gpu_probe import probe_directml
        image = next(rgb for split,rgb,_,_,_ in samples if split == "validation")
        try:
            details = {"status":"measured", **probe_directml(onnx, detector_input(next(tiles(image))[-1]), repeats=6)}
            min_vram = ceil(details["sampledPeakLocalBytes"] / 2**20) + 256
        except (RuntimeError, OSError, ort.capi.onnxruntime_pybind11_state.Fail) as error:
            details = {"status":"unavailable", "errorType":type(error).__name__}
    return {**result, "accelerator": {**profile(device), "directml":details},
            "durationMs": round((time.perf_counter()-started)*1000), "onnxMaxDifference": delta,
            "modelMetadata": provenance(ARCHITECTURE, onnx, directml_supported=bool(min_vram), min_vram_mb=min_vram)}


def train_detection(manifest, root, folder):
    return train_samples(load_samples(manifest, root), folder, epochs=manifest["epochs"],
                         seed=manifest["seed"], previous=manifest.get("base"), root=root)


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
    del session
    prior = inference(verified(root, previous["files"]["model.onnx"])) if previous else None
    base_rows = [(truth,predict_boxes(rgb,review,prior) if prior else np.empty((0,5))) for split,rgb,review,truth,_ in samples if split=="test"]
    test = [(truth,pred) for split,_,truth,pred in measurements if split=="test"]
    per_field = [{"fieldId": field, "candidate": detection_metrics([(truth,pred)], threshold)}
                 for split,field,truth,pred in measurements if split=="test"]
    return {"architecture":ARCHITECTURE, "threshold":threshold, "candidate":detection_metrics(test,threshold),
            "validation":detection_metrics(val,threshold),
            "baseline":detection_metrics(base_rows,previous["threshold"] if previous else threshold),
            "testFields":per_field, "baselineKind":"previous-model" if previous else "zero-count"}


def infer_detection(rgb, valid, meta, root, folder, model):
    import threading
    import onnxruntime as ort
    meter = None
    readings = []
    sample_thread = None
    stop = threading.Event()
    from model_distribution import cached_artifact
    metadata = validate_model(model.get("modelMetadata", {}))
    path = cached_artifact(root, model["files"]["model.onnx"], metadata)
    if model["modelMetadata"]["architecture"] != ARCHITECTURE:
        raise ValueError("Nesne tespiti için RF-DETR Small modeli gerekli.")
    started = time.perf_counter()
    if "DmlExecutionProvider" in ort.get_available_providers():
        from dxgi_meter import Meter
        try:
            meter = Meter()
        except (RuntimeError, OSError):
            pass
        if meter:
            def sample():
                while not stop.wait(.015):
                    try:
                        readings.append(meter.sample())
                    except RuntimeError:
                        break
            sample_thread = threading.Thread(target=sample)
            sample_thread.start()
    fallback_reason = None
    try:
        session = inference(path, prefer_gpu=bool(meter))
        prediction = predict_boxes(rgb, valid, session)
        if meter:
            readings.append(meter.sample())
    except (ValueError, RuntimeError, OSError, ort.capi.onnxruntime_pybind11_state.Fail) as error:
        if not meter:
            raise
        # Retry the verified artifact on CPU if the driver or adapter cannot
        # initialize or the acceleration budget is no longer available.
        session = None
        fallback_reason = type(error).__name__
        session = inference(path)
        prediction = predict_boxes(rgb, valid, session)
    finally:
        stop.set()
        if sample_thread:
            sample_thread.join()
        if meter:
            meter.close()
    accelerated = session.get_providers()[0] == "DmlExecutionProvider"
    acceleration = {"device": meter.name if meter and accelerated else "CPU",
                    "peakDeviceBytes": max((value[0] for value in readings), default=None) if accelerated else None,
                    "peakAllocatedBytes": None, "sampled": bool(readings) and accelerated,
                    "seconds": time.perf_counter() - started, "fallbackReason": fallback_reason}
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
