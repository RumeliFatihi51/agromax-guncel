"""Transfer learning, immutable holdouts and ONNX inference."""
import json
import os
from pathlib import Path
import time

import numpy as np
import onnxruntime as ort
from safetensors.torch import load_file, save_file
import timm
import torch
from torch import nn
from torch.nn import functional as F

from provenance import provenance
from imagery import EDGE, STEP, TILE, outputs, predict, preview, raster_state, sha256, tiles

ENCODER = "mobilenetv3_small_100.lamb_in1k"
HF_REVISION = "76b303ec28c466e9df37f4745dfb7aef20ab87ae"
ENCODER_SHA = "46d2c063b18125884c48937afa4c49e18128869e52e8db96df48bf0a4d7ff697"
ARCHITECTURE = "weed-mobilenetv3-small-rgb-v1"
THRESHOLDS = (0.30, 0.40, 0.50, 0.60, 0.70)


class WeedModel(nn.Module):
    def __init__(self, weights, previous=None):
        super().__init__()
        base = timm.create_model(ENCODER, pretrained=False)
        if not previous:
            if sha256(weights) != ENCODER_SHA:
                raise ValueError("Başlangıç ağırlığı doğrulanamadı.")
            base.load_state_dict(load_file(str(weights)), strict=True)
        self.encoder = nn.Sequential(base.conv_stem, base.bn1, *list(base.blocks.children())[:2])
        self.encoder.requires_grad_(False)
        self.encoder.eval()
        with torch.no_grad():
            channels = self.encoder(torch.zeros(1, 3, TILE, TILE)).shape[1]
        self.register_buffer("mean", torch.tensor([.485, .456, .406]).reshape(1, 3, 1, 1))
        self.register_buffer("std", torch.tensor([.229, .224, .225]).reshape(1, 3, 1, 1))
        self.decoder = nn.Sequential(nn.Conv2d(channels + 3, 24, 3, padding=1), nn.ReLU(),
                                     nn.Conv2d(24, 12, 3, padding=1), nn.ReLU(), nn.Conv2d(12, 1, 1))
        if previous:
            self.load_state_dict(load_file(str(previous)), strict=True)

    def forward(self, rgb):
        with torch.no_grad():
            context = self.encoder((rgb - self.mean) / self.std)
        context = F.interpolate(context, size=(TILE, TILE), mode="bilinear", align_corners=False)
        return self.decoder(torch.cat([rgb, context], dim=1))


class ExportModel(nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, rgb):
        return torch.sigmoid(self.model(rgb))


def inference(path, prefer_gpu=False):
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    if prefer_gpu and "DmlExecutionProvider" in ort.get_available_providers():
        options.enable_mem_pattern = False
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        from dxgi_meter import Meter
        meter = Meter()
        try:
            index = meter.index
            current, budget = meter.sample()
            if budget - current < 256 * 1024**2:
                raise ValueError("DirectML için yeterli yerel ekran belleği bütçesi yok.")
        finally:
            meter.close()
        return ort.InferenceSession(str(path), sess_options=options, providers=[
            ("DmlExecutionProvider", {"device_id": index}), "CPUExecutionProvider"])
    return ort.InferenceSession(str(path), sess_options=options, providers=["CPUExecutionProvider"])


def counts(scores, truth, threshold):
    valid = truth != 255
    signal = scores[valid] >= threshold
    targets = truth[valid] == 1
    return dict(tp=int(np.count_nonzero(signal & targets)), fp=int(np.count_nonzero(signal & ~targets)),
                fn=int(np.count_nonzero(~signal & targets)), tn=int(np.count_nonzero(~signal & ~targets)))


def metrics(values):
    tp, fp, fn, tn = (values[k] for k in ("tp", "fp", "fn", "tn"))
    return {**values, "iou": tp / max(1, tp + fp + fn), "precision": tp / max(1, tp + fp),
            "recall": tp / max(1, tp + fn), "falsePositiveRate": fp / max(1, fp + tn)}


def combine(rows):
    return metrics({key: sum(row[key] for row in rows) for key in ("tp", "fp", "fn", "tn")})


def training_tiles(samples, rng):
    examples = []
    for rgb, target in samples:
        truth = np.pad(target, ((EDGE, EDGE + STEP), (EDGE, EDGE + STEP)), constant_values=255)
        for row, col, _, _, raw in tiles(rgb):
            label = truth[row:row + TILE, col:col + TILE]
            if np.count_nonzero(label != 255) >= 16:
                examples.append((raw, label))
    if not examples or len(examples) > 2048:
        raise ValueError("Bu pilot için eğitim döşemesi sayısı 1–2048 aralığında olmalı.")
    return [examples[index] for index in rng.permutation(len(examples))]


def verified(root, file):
    path = (root / file["key"]).resolve()
    if not path.is_relative_to(root) or not path.is_file() or sha256(path) != file["sha256"]:
        raise ValueError("Dondurulmuş kaynak dosyasının özeti eşleşmiyor.")
    return path


def train(manifest, root, folder):
    torch.set_num_threads(2)
    torch.manual_seed(manifest["seed"])
    rng = np.random.default_rng(manifest["seed"])
    previous = manifest.get("base")
    checkpoint = verified(root, previous["files"]["model.safetensors"]) if previous else None
    model = WeedModel(Path(os.environ["AGROMAX_VISION_WEIGHTS"]), checkpoint)
    model.eval()  # Frozen encoder keeps published normalization statistics.
    optimizer = torch.optim.AdamW(model.decoder.parameters(), lr=0.004 if not previous else 0.002)
    partitions = {"train": [], "validation": [], "test": []}
    if sum(row["image"]["bytes"] for row in manifest["samples"]) > 160_000_000:
        raise ValueError("Bir eğitim işi için toplam kaynak dosyası sınırı aşıldı.")
    decoded_pixels = 0
    for entry in manifest["samples"]:
        rgb, target, _ = raster_state(verified(root, entry["image"]), entry["parcel"], entry["features"])
        decoded_pixels += target.size
        if decoded_pixels > 24_000_000:
            raise ValueError("Pilot eğitim işi 24 milyon kaynak pikseliyle sınırlı.")
        partitions[entry["split"]].append((entry["fieldId"], rgb, target))
    training = [(rgb, target) for _, rgb, target in partitions["train"]]
    if not (any(np.any(y == 1) for _, y in training) and any(np.any(y == 0) for _, y in training)):
        raise ValueError("Eğitimde hem yabancı ot hem doğrulanmış arka plan pikseli gerekli.")
    losses = []
    for _ in range(manifest["epochs"]):
        examples = training_tiles(training, rng)
        total = 0
        for start in range(0, len(examples), 6):
            batch = examples[start:start+6]
            x = torch.from_numpy(np.stack([rgb for rgb, _ in batch])).float() / 255
            y = torch.from_numpy(np.stack([label for _, label in batch]))
            valid = y != 255
            predicted = model(x)[:, 0][valid]
            expected = y[valid].float()
            positives = expected.sum().item()
            weight = min(6.0, max(1.0, (len(expected) - positives) / max(1.0, positives)))
            loss = F.binary_cross_entropy_with_logits(predicted, expected, pos_weight=torch.tensor(weight))
            optimizer.zero_grad()
            loss.backward()
            optimizer.step()
            total += loss.item()
        losses.append(round(total / ((len(examples) + 5) // 6), 6))

    save_file(model.state_dict(), str(folder / "model.safetensors"))
    exported = ExportModel(model).eval()
    probe = torch.rand(1, 3, TILE, TILE)
    torch.onnx.export(exported, (probe,), str(folder / "model.onnx"), input_names=["rgb"],
                      output_names=["score"], opset_version=17, dynamo=False)
    session = inference(folder / "model.onnx")
    with torch.inference_mode():
        parity = float(np.max(np.abs(exported(probe).numpy() - session.run(["score"], {"rgb": probe.numpy()})[0])))
    if parity > 0.0001:
        raise ValueError("ONNX çıktısı PyTorch ile eşleşmedi.")

    val = [(predict(rgb, session), target) for _, rgb, target in partitions["validation"]]
    if not any(np.any(y == 1) for _, y in val):
        raise ValueError("Doğrulama alanlarında pozitif saha etiketi gerekli.")
    threshold = max(THRESHOLDS, key=lambda t: (combine([counts(x, y, t) for x, y in val])["iou"], -abs(t-.5)))
    base_session = inference(verified(root, previous["files"]["model.onnx"])) if previous else None
    by_field = {}
    for field, rgb, target in partitions["test"]:
        candidate = counts(predict(rgb, session), target, threshold)
        if base_session:
            baseline = counts(predict(rgb, base_session), target, previous["threshold"])
        else:
            r, g, b = rgb.astype(np.int16)
            baseline = counts((2 * g - r - b > 48).astype(np.float32), target, 0.5)
        row = by_field.setdefault(field, {"candidate": [], "baseline": []})
        row["candidate"].append(candidate)
        row["baseline"].append(baseline)
    fields = [{"fieldId": f, "candidate": combine(p["candidate"]), "baseline": combine(p["baseline"])}
              for f, p in by_field.items()]
    return {"architecture": ARCHITECTURE, "encoderRevision": HF_REVISION, "encoderSha256": ENCODER_SHA,
            "threshold": threshold, "loss": losses, "onnxMaxDifference": parity,
            "validation": combine([counts(x, y, threshold) for x, y in val]),
            "candidate": combine([row["candidate"] for row in fields]),
            "baseline": combine([row["baseline"] for row in fields]),
            "baselineKind": "previous-model" if previous else "excess-green",
            "testFields": fields, "torch": str(torch.__version__), "onnxruntime": ort.__version__}


def work(job, root):
    start = time.perf_counter()
    manifest = job["manifest"]
    directory = (root / job["output"]).resolve()
    if not directory.is_relative_to(root):
        raise ValueError("Çıktı alanı geçersiz.")
    directory.mkdir(parents=True, exist_ok=True)
    if job["kind"] == "train":
        if manifest.get("engine") == "detect":
            from detection import train_detection
            result = train_detection(manifest, root, directory)
            names = ("model.safetensors", "model.onnx")
        else:
            if manifest.get("backbone") == "dinov2":
                from dino_tasks import train_dino
                result = train_dino(manifest, root, directory)
            else:
                result = train(manifest, root, directory)
            names = ("model.safetensors", "model.onnx")
    else:
        rgb, valid, profile = raster_state(verified(root, manifest["image"]), manifest["parcel"])
        metadata = {"validPixels": int(np.count_nonzero(valid)), "width": profile["width"],
                    "height": profile["height"], "crs": profile["crs"].to_string()}
        if job["kind"] == "inspect":
            return {"result": {**metadata, "bounds": preview(directory, rgb, valid, profile)},
                    "files": {"preview.png": sha256(directory / "preview.png")}}
        model = manifest["model"]
        if manifest.get("engine") == "detect" or model.get("architecture") == "rf-detr-small":
            if model.get("architecture") != "rf-detr-small":
                raise ValueError("Arşivdeki eski dedektör ile yeni analiz yapılamaz.")
            from detection import infer_detection
            result = infer_detection(rgb, valid, profile, root, directory, model)
        elif model.get("architecture") in ("dinov2-large", "dinov2-base"):
            from dino_tasks import infer_dino
            result = infer_dino(rgb, valid, profile, root, directory, model)
        elif model.get("architecture") in (ARCHITECTURE, None):
            session = inference(verified(root, model["files"]["model.onnx"]))
            result = outputs(directory, predict(rgb, session), valid, profile, model["threshold"])
        else:
            raise ValueError("Model mimarisi desteklenmiyor.")
        result["modelId"] = model["id"]
        names = ("mask.tif", "findings.geojson")
    if job["kind"] == "train" and "modelMetadata" not in result:
        result["modelMetadata"] = provenance(result["architecture"], directory / "model.onnx")
    return {"result": {**result, "durationMs": round((time.perf_counter() - start) * 1000)},
            "files": {name: sha256(directory / name) for name in names}}
