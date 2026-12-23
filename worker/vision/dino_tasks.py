"""Train heads on cached frozen features. Backbone remains an independent immutable asset."""
import gc
import time

import numpy as np
from safetensors.torch import load_file, save_file
import torch

from contextlib import ExitStack
from dino import DeviceMemoryPressure, Encoder, SpatialHead, SIZE, pixel_input, spatial_loss, torch_device, window_tiles
from imagery import outputs, raster_state
from model import combine, counts, inference, predict, verified


def infer_scores(rgb, encoder, session):
    scores = np.empty(rgb.shape[1:], dtype=np.float32)
    for y, x, h, w, edge, tile in window_tiles(rgb):
        tokens = encoder.features(tile)
        result = session.run(["score"], {"tokens": tokens.numpy(), "rgb": pixel_input(tile).numpy()})[0][0, 0]
        scores[y:y+h, x:x+w] = result[edge:edge+h, edge:edge+w]
    return scores


def threshold_gate(choices, items):
    return max(choices, key=lambda t: (combine([counts(x, y, t) for x, y in items])["iou"], -abs(t-.5)))


class Export(torch.nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, tokens, rgb):
        return torch.sigmoid(self.model(tokens, rgb))


def run_training(manifest, root, folder, model_name, reason=None):
    with ExitStack() as encoders:
        return train_with_encoder(manifest, root, folder, model_name, reason, encoders)


def train_with_encoder(manifest, root, folder, model_name, reason, encoders):
    started = time.perf_counter()
    torch.set_num_threads(4)
    torch.manual_seed(manifest["seed"])
    device = torch_device()
    encoder = encoders.enter_context(Encoder(model_name, device, prefer_directml=True))
    memory = {"backbone": model_name, "backboneSha256": encoder.digest, "tile": SIZE, "fallbackReason": reason}
    previous = manifest.get("base")
    previous_name = previous.get("architecture") if previous else None
    head = SpatialHead(encoder.channels)
    if previous and previous_name == model_name:
        state = load_file(str(verified(root, previous["files"]["model.safetensors"])))
        for key, tensor in state.items():
            if key not in head.state_dict() or head.state_dict()[key].shape != tensor.shape:
                raise ValueError("Önceki segmentasyon başlığının boyutları uyuşmuyor.")
        head.load_state_dict(state, strict="context.0.weight" in state)
    cache, calibration, holdout = [], [], []
    max_pixels = 2_000_000
    pixels = 0
    for row in manifest["samples"]:
        rgb, truth, _ = raster_state(verified(root, row["image"]), row["parcel"], row["features"])
        pixels += truth.size
        if pixels > max_pixels:
            raise ValueError("DINO pilotu için koşum başına 2 milyon etiketli kaynak pikseli sınırı var. Etiketli kırpımlar kullan.")
        if row["split"] == "train":
            for y, x, h, w, edge, tile in window_tiles(rgb):
                target = truth[y:y+h, x:x+w]
                if np.count_nonzero(target != 255) >= 32:
                    cache.append((encoder.features(tile), pixel_input(tile), torch.from_numpy(target.copy()), edge))
        else:
            (calibration if row["split"] == "validation" else holdout).append((row["fieldId"], rgb, truth))
    if not cache or not any(torch.any(target == 1) for _, _, target, _ in cache):
        raise ValueError("Eğitimde onaylı pozitif örnek gerekli.")
    optimizer = torch.optim.AdamW(head.parameters(), lr=.002)
    rng = np.random.default_rng(manifest["seed"])
    losses = []
    for _ in range(manifest["epochs"]):
        total = 0.
        for index in rng.permutation(len(cache)):
            tokens, rgb, target, edge = cache[index]
            h, w = target.shape
            mask = target != 255
            logits = head(tokens, rgb)[0, 0, edge:edge+h, edge:edge+w][mask]
            labels = target[mask].float()
            loss = spatial_loss(logits, labels)
            optimizer.zero_grad()
            loss.backward()
            optimizer.step()
            total += loss.item()
        losses.append(total / len(cache))
    save_file(head.state_dict(), str(folder / "model.safetensors"))
    example = cache[0][:2]
    export = Export(head).eval()
    torch.onnx.export(export, example, str(folder / "model.onnx"), input_names=["tokens", "rgb"],
                      output_names=["score"], opset_version=17, dynamo=False)
    session = inference(folder / "model.onnx")
    with torch.inference_mode():
        delta = float(np.max(np.abs(export(*example).numpy() - session.run(
            ["score"], {"tokens": example[0].numpy(), "rgb": example[1].numpy()})[0])))
    if delta > .0001:
        raise ValueError("ONNX başlığı PyTorch ile eşleşmedi.")
    val = [(infer_scores(rgb, encoder, session), y) for _, rgb, y in calibration]
    if not any(np.any(y == 1) for _, y in val):
        raise ValueError("Doğrulama grubunda pozitif piksel gerekli.")
    threshold = threshold_gate(tuple(np.arange(.15, .86, .05)), val)
    test = [(field, rgb, y, infer_scores(rgb, encoder, session)) for field, rgb, y in holdout]
    memory.update(encoder.measurements())
    if previous_name != model_name:
        encoder.close()
        gc.collect()
        if device.type == "cuda":
            torch.cuda.empty_cache()
        if previous_name in ("dinov2-large", "dinov2-base"):
            baseline_device = torch.device("cpu") if reason else device
            encoder = encoders.enter_context(Encoder(previous_name, baseline_device, prefer_directml=not reason))
    prior = inference(verified(root, previous["files"]["model.onnx"])) if previous else None
    groups = {}
    for field, rgb, truth, scores in test:
        if not previous:
            r, g, b = rgb.astype(np.int16)
            baseline = counts((2*g-r-b > 48).astype(np.float32), truth, .5)
        else:
            pred = infer_scores(rgb, encoder, prior) if previous_name in ("dinov2-large", "dinov2-base") else predict(rgb, prior)
            baseline = counts(pred, truth, previous["threshold"])
        rows = groups.setdefault(field, ([], []))
        rows[0].append(counts(scores, truth, threshold))
        rows[1].append(baseline)
    fields = [{"fieldId": field, "candidate": combine(a), "baseline": combine(b)} for field, (a, b) in groups.items()]
    return {"architecture": model_name, "encoderSha256": memory["backboneSha256"], "accelerator": memory,
            "threshold": threshold, "loss": losses, "onnxMaxDifference": delta,
            "validation": combine([counts(x, y, threshold) for x, y in val]),
            "candidate": combine([row["candidate"] for row in fields]), "baseline": combine([row["baseline"] for row in fields]),
            "baselineKind": "previous-model" if previous else "excess-green", "testFields": fields,
            "torch": str(torch.__version__), "onnxruntime": "verified", "durationMs": round((time.perf_counter()-started)*1000)}


def train_dino(manifest, root, folder):
    failure = None
    try:
        return run_training(manifest, root, folder, "dinov2-large")
    except DeviceMemoryPressure as error:
        failure = f"DINOv2 Large: {error}"
    except torch.cuda.OutOfMemoryError:
        failure = "DINOv2 Large için GPU bellek sınırı aşıldı."
    gc.collect()
    torch.cuda.empty_cache()
    return run_training(manifest, root, folder, "dinov2-base", failure)


def infer_dino(rgb, valid, meta, root, folder, model):
    device = torch_device()
    with Encoder(model["architecture"], device, prefer_directml=True) as encoder:
        if model.get("encoderSha256") != encoder.digest:
            raise ValueError("Modelin dondurulmuş kodlayıcı özeti eşleşmedi.")
        result = outputs(folder, infer_scores(rgb, encoder, inference(verified(root, model["files"]["model.onnx"]))),
                         valid, meta, model["threshold"])
        return {**result, "tile": SIZE, "device": "DmlExecutionProvider" if encoder.direct else result["device"],
                "accelerator": encoder.measurements()}
