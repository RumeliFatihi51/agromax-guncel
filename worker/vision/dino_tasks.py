"""DINOv2 segmentation training, frozen by default with optional CUDA adaptation."""
from contextlib import ExitStack
import gc
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import time

import numpy as np
from PIL import Image
from safetensors.torch import load_file, save_file
import torch

from dino import DeviceMemoryPressure, Encoder, SpatialHead, SIZE, pixel_input, spatial_loss, torch_device, window_tiles
from imagery import outputs, raster_state
from model import combine, counts, inference, predict, verified
from provenance import provenance


def infer_scores(rgb, encoder, session):
    scores = np.empty(rgb.shape[1:], dtype=np.float32)
    for y, x, h, w, edge, tile in window_tiles(rgb):
        inputs = {"rgb": pixel_input(tile).numpy()}
        if encoder is not None:
            inputs["tokens"] = encoder.features(tile).numpy()
        result = session.run(["score"], inputs)[0][0, 0]
        scores[y:y+h, x:x+w] = result[edge:edge+h, edge:edge+w]
    return scores


def threshold_gate(choices, items):
    return max(choices, key=lambda t: (combine([counts(x, y, t) for x, y in items])["iou"], -abs(t-.5)))


class Export(torch.nn.Module):
    def __init__(self, model, encoder=None):
        super().__init__()
        self.model = model
        self.encoder = encoder
        if encoder is not None:
            self.backbone = encoder.encoder

    def forward(self, *inputs):
        if self.encoder is None:
            tokens, rgb = inputs
        else:
            rgb, = inputs
            tokens = self.encoder.forward(rgb)
        return torch.sigmoid(self.model(tokens, rgb))


def resize_tile(rgb, target):
    image = Image.fromarray(np.moveaxis(rgb, 0, -1))
    return (np.asarray(image.resize((SIZE, SIZE), Image.Resampling.BILINEAR)).transpose(2, 0, 1),
            np.asarray(Image.fromarray(target).resize((SIZE, SIZE), Image.Resampling.NEAREST)))


def variants(training, seed):
    rng = np.random.default_rng(seed)
    for _, image, truth in training:
        for edge_size in (SIZE, 384, 640):
            step = edge_size * 3 // 4
            edge = (edge_size - step) // 2
            padded = np.pad(truth, ((edge, edge+step), (edge, edge+step)), constant_values=255)
            for y, x, _, _, _, tile in window_tiles(image, edge_size, step):
                target = padded[y:y+edge_size, x:x+edge_size]
                if np.count_nonzero(target != 255) < 32:
                    continue
                if edge_size != SIZE:
                    tile, target = resize_tile(tile, target)
                    turn = int(rng.integers(0, 4))
                    tile = np.rot90(tile, turn, axes=(1, 2))
                    target = np.rot90(target, turn)
                    shade = np.linspace(rng.uniform(.68, 1.), rng.uniform(.88, 1.12), SIZE)
                    color = rng.uniform(.90, 1.10, size=(3, 1, 1))
                    tile = np.clip(tile * shade[None, None, :] * color, 0, 255).astype(np.uint8)
                # Preserve the spatial mask, including the ignored margins.
                yield tile, torch.from_numpy(target.copy())


def read_samples(manifest, root):
    partitions = {name: [] for name in ("train", "validation", "test")}
    pixels = 0
    for row in manifest["samples"]:
        rgb, truth, _ = raster_state(verified(root, row["image"]), row["parcel"], row["features"])
        pixels += truth.size
        if pixels > 2_000_000:
            raise ValueError("DINO yerel işi en fazla 2 milyon etiketli kaynak pikselini işler.")
        partitions[row["split"]].append((row["fieldId"], rgb, truth))
    return partitions


def fit_head(partitions, encoder, *, seed, epochs, mode, previous_head=None, batch_size=1, lr=.002):
    with TemporaryDirectory(prefix="agromax-segmentation-cache-") as folder:
        return fit_cached(partitions, encoder, seed, epochs, mode, previous_head, Path(folder), batch_size, lr)


def fit_cached(partitions, encoder, seed, epochs, mode, previous_head, folder, batch_size, lr):
    if not 1 <= batch_size <= 32 or not 0 < lr <= .1:
        raise ValueError("Invalid batch size or learning rate.")
    if any(not rows or not any(np.any(target == 1) for _, _, target in rows) for rows in partitions.values()):
        raise ValueError("Eğitim, doğrulama ve test bölümlerinde pozitif piksel gerekli.")
    device = encoder.device if mode == "last-block" else torch.device("cpu")
    head = SpatialHead(encoder.channels).to(device)
    if previous_head:
        state = load_file(str(previous_head))
        if not any(key.startswith("backbone:") for key in state):
            head.load_state_dict(state, strict="context.0.weight" in state)
    adapted = []
    if mode == "last-block":
        if device.type != "cuda":
            raise ValueError("DINO son katman eğitimi CUDA ortamı gerektirir.")
        # FP32 parameters for stable AdamW updates. CUDA autocast limits activation memory.
        encoder.encoder.float()
        encoder.dtype = torch.float32
        for module in (encoder.encoder.blocks[-1], encoder.encoder.norm):
            adapted.extend(module.requires_grad_(True).parameters())
    head_parameters = list(head.parameters())
    groups = [{"params": head_parameters, "lr": lr}]
    if adapted:
        groups.append({"params": adapted, "lr": lr / 200})
    optimizer = torch.optim.AdamW(groups)
    schedule = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs, eta_min=lr / 2000)
    scaler = torch.amp.GradScaler("cuda", enabled=bool(adapted))
    rng = np.random.default_rng(seed)
    training = []
    for tile, target in variants(partitions["train"], seed):
        if len(training) >= 8192:
            raise ValueError("Eğitimde en fazla 8192 yama destekleniyor. Veri setini ayrı koşuma böl.")
        tokens = None if adapted else encoder.features(tile)
        rgb = pixel_input(tile)
        if len(training) >= 128:
            path = folder / f"{len(training)}.safetensors"
            tensors = {"rgb":rgb,"target":target}
            if tokens is not None:
                tensors["tokens"] = tokens
            save_file({key:value.contiguous() for key,value in tensors.items()}, str(path))
            training.append(path)
        else:
            training.append((tokens, rgb, target))
    validation = []
    for _, rgb, truth in partitions["validation"]:
        rows = []
        for y, x, h, w, edge, tile in window_tiles(rgb):
            rows.append((y, x, h, w, edge, None if adapted else encoder.features(tile), pixel_input(tile)))
        validation.append((truth, rows))

    best, losses, stale = None, [], 0
    trainable = {key: value for key, value in encoder.encoder.named_parameters() if value.requires_grad} if adapted else {}
    for _ in range(epochs):
        head.train()
        total = 0.
        order = rng.permutation(len(training))
        optimizer.zero_grad(set_to_none=True)
        for position, index in enumerate(order):
            sample = training[index]
            if isinstance(sample, Path):
                hydrated = load_file(str(sample))
                tokens, rgb, target = hydrated.get("tokens"), hydrated["rgb"], hydrated["target"]
            else:
                tokens, rgb, target = sample
            rgb, target = rgb.to(device), target.to(device)
            mask = target != 255
            with torch.autocast(device_type=device.type, dtype=torch.float16, enabled=bool(adapted)):
                if adapted:
                    tokens = encoder.forward(rgb)
                logits = head(tokens, rgb)[0, 0][mask].float()
                loss = spatial_loss(logits, target[mask].float())
            group_count = min(batch_size, len(order) - (position // batch_size) * batch_size)
            scaler.scale(loss / group_count).backward()
            if (position + 1) % batch_size == 0 or position + 1 == len(order):
                scaler.unscale_(optimizer)
                torch.nn.utils.clip_grad_norm_(head_parameters + adapted, 1.0, error_if_nonfinite=not bool(adapted))
                scaler.step(optimizer)
                scaler.update()
                optimizer.zero_grad(set_to_none=True)
            total += loss.item()
        losses.append(total / len(training))
        schedule.step()
        head.eval()
        items = []
        with torch.inference_mode():
            for truth, rows in validation:
                scores = np.empty(truth.shape, dtype=np.float32)
                for y, x, h, w, edge, tokens, rgb in rows:
                    rgb = rgb.to(device)
                    if adapted:
                        tokens = encoder.forward(rgb)
                    result = head(tokens, rgb)[0, 0].sigmoid().cpu().numpy()
                    scores[y:y+h, x:x+w] = result[edge:edge+h, edge:edge+w]
                items.append((scores, truth))
        threshold = threshold_gate(tuple(np.arange(.15, .86, .05)), items)
        quality = combine([counts(x, y, threshold) for x,y in items])["iou"]
        if best is None or quality > best[0] + 1e-5:
            snapshot = {key: value.detach().cpu().clone() for key, value in head.state_dict().items()}
            snapshot.update({"backbone:"+key: value.detach().cpu().clone() for key, value in trainable.items()})
            best, stale = (quality, snapshot, len(losses)), 0
        else:
            stale += 1
            if stale >= 4:
                break
    _, state, best_epoch = best
    head.load_state_dict({key: value for key, value in state.items() if not key.startswith("backbone:")})
    with torch.no_grad():
        for key, value in trainable.items():
            value.copy_(state["backbone:"+key])
    probe = (training[0][1],) if adapted else training[0][:2]
    return head, state, probe, losses, best_epoch


def run_training(manifest, root, folder, model_name, reason=None, partitions=None):
    started = time.perf_counter()
    torch.set_num_threads(4)
    torch.manual_seed(manifest["seed"])
    device = torch_device()
    mode = manifest.get("adaptation", "frozen")
    previous = manifest.get("base")
    previous_name = previous.get("architecture") if previous else None
    partitions = partitions if partitions is not None else read_samples(manifest, root)
    names = ("tokens", "rgb") if mode == "frozen" else ("rgb",)
    with ExitStack() as encoders:
        encoder = encoders.enter_context(Encoder(model_name, device, prefer_directml=mode == "frozen"))
        previous_head = verified(root, previous["files"]["model.safetensors"]) if previous_name == model_name else None
        head, state, probe, losses, best_epoch = fit_head(partitions, encoder, seed=manifest["seed"],
            epochs=manifest["epochs"], mode=mode, previous_head=previous_head,
            batch_size=manifest.get("batch_size",1), lr=manifest.get("lr",.002))
        save_file(state, str(folder / "model.safetensors"))
        integrated = mode == "last-block"
        training_memory = encoder.measurements()
        if integrated:
            encoder.encoder.to("cpu")
            encoder.device = torch.device("cpu")
        export = Export(head.cpu().eval(), encoder if integrated else None).eval()
        with torch.inference_mode():
            expected = export(*probe).numpy()
        if integrated:
            encoder.freeze_export_grid()
            with torch.inference_mode():
                grid_delta = float(np.max(np.abs(expected - export(*probe).numpy())))
            if not np.isfinite(grid_delta) or grid_delta > .00001:
                raise ValueError("Sabit konum gömme ızgarası özgün PyTorch çıktısıyla eşleşmedi.")
        if integrated:
            encoder.explicit_export_attention()
        with torch.inference_mode():
            explicit_expected = export(*probe).numpy()
        attention_delta = float(np.max(np.abs(expected - explicit_expected)))
        if not np.isfinite(attention_delta) or attention_delta > .0001:
            raise ValueError(f"Özgün ve açık attention hesapları uyuşmadı (max difference={attention_delta:.9g}).")
        for fold_constants in (False, True):
            torch.onnx.export(export, probe, str(folder / "model.onnx"), input_names=list(names), output_names=["score"],
                              opset_version=17, dynamo=False, external_data=False, do_constant_folding=fold_constants)
            session = inference(folder / "model.onnx")
            actual = session.run(["score"], dict(zip(names, (p.numpy() for p in probe))))[0]
            delta = max(float(np.max(np.abs(expected - actual))),
                        float(np.max(np.abs(explicit_expected - actual))))
            if np.isfinite(delta) and delta <= .0001:
                break
            del session
            gc.collect()
        print(f"ONNX parity: max absolute difference={delta:.9g}; attention={attention_delta:.9g}", flush=True)
        if not np.isfinite(delta) or delta > .0001:
            np.savez_compressed(folder/"export-diagnostic.npz", **{name:p.numpy() for name,p in zip(names,probe)},
                                expected=expected, explicit_expected=explicit_expected, actual=actual)
            raise ValueError(f"ONNX modeli PyTorch ile eşleşmedi (max difference={delta:.9g}).")
        predictor = None if integrated else encoder
        val = [(infer_scores(rgb, predictor, session), y) for _,rgb,y in partitions["validation"]]
        threshold = threshold_gate(tuple(np.arange(.15, .86, .05)), val)
        test = [(field,rgb,y,infer_scores(rgb, predictor, session)) for field,rgb,y in partitions["test"]]
        memory = {**(training_memory if integrated else encoder.measurements()), "backbone": model_name, "backboneSha256": encoder.digest,
                  "tile": SIZE, "fallbackReason": reason}
        del export, session
        baseline_encoder = encoder
        if previous and previous_name in ("dinov2-large", "dinov2-base") and not previous.get("encoderIntegrated"):
            if previous_name != model_name or integrated:
                encoder.close()
                gc.collect()
                torch.cuda.empty_cache()
                baseline_encoder = encoders.enter_context(Encoder(previous_name, torch.device("cpu") if reason else device,
                                                                   prefer_directml=not reason))
        prior = inference(verified(root, previous["files"]["model.onnx"])) if previous else None
        groups = {}
        for field, rgb, truth, scores in test:
            if prior is None:
                r,g,b = rgb.astype(np.int16)
                baseline = counts((2*g-r-b > 48).astype(np.float32), truth, .5)
            else:
                if previous.get("encoderIntegrated"):
                    pred = infer_scores(rgb, None, prior)
                elif previous_name in ("dinov2-large", "dinov2-base"):
                    pred = infer_scores(rgb, baseline_encoder, prior)
                else:
                    pred = predict(rgb, prior)
                baseline = counts(pred, truth, previous["threshold"])
            candidates, baselines = groups.setdefault(field, ([], []))
            candidates.append(counts(scores, truth, threshold))
            baselines.append(baseline)
    fields = [{"fieldId": field, "candidate": combine(a), "baseline": combine(b)} for field,(a,b) in groups.items()]
    return {"architecture": model_name, "encoderSha256": memory["backboneSha256"], "encoderIntegrated": integrated,
            "modelMetadata": provenance(model_name, folder / "model.onnx"), "accelerator": memory,
            "trainingMode": mode, "batchSize": manifest.get("batch_size",1), "learningRate": manifest.get("lr",.002), "bestEpoch": best_epoch, "threshold": threshold, "loss": losses, "onnxMaxDifference": delta,
            "validation": combine([counts(x,y,threshold) for x,y in val]),
            "candidate": combine([row["candidate"] for row in fields]), "baseline": combine([row["baseline"] for row in fields]),
            "baselineKind": "previous-model" if previous else "excess-green", "testFields": fields,
            "torch": str(torch.__version__), "onnxruntime": "verified", "durationMs": round((time.perf_counter()-started)*1000)}


def train_dino(manifest, root, folder, partitions=None):
    chosen = manifest.get("architecture") or os.environ.get("AGROMAX_DINO_PREFERRED", "dinov2-large")
    try:
        return run_training(manifest, root, folder, chosen, partitions=partitions)
    except (DeviceMemoryPressure, torch.cuda.OutOfMemoryError) as error:
        if chosen == "dinov2-base":
            raise
        failure = f"DINOv2 Large: {error}"
    gc.collect()
    torch.cuda.empty_cache()
    return run_training(manifest, root, folder, "dinov2-base", failure, partitions=partitions)


def infer_dino(rgb, valid, meta, root, folder, model):
    from model_distribution import cached_artifact
    path = cached_artifact(root, model["files"]["model.onnx"], model.get("modelMetadata"))
    if model.get("encoderIntegrated"):
        session = inference(path, prefer_gpu=model["modelMetadata"]["directml_supported"])
        result = outputs(folder, infer_scores(rgb, None, session), valid, meta, model["threshold"])
        return {**result, "tile": SIZE, "device": session.get_providers()[0]}
    device = torch_device()
    try:
        return infer_split_dino(rgb, valid, meta, path, folder, model, device, prefer_directml=True)
    except (DeviceMemoryPressure, torch.cuda.OutOfMemoryError):
        torch.cuda.empty_cache()
        result = infer_split_dino(rgb, valid, meta, path, folder, model, torch.device("cpu"), prefer_directml=False)
        result["accelerator"]["fallbackReason"] = "Etkin gövde, ekran belleği sınırı nedeniyle CPU'da çalıştırıldı."
        return result


def infer_split_dino(rgb, valid, meta, path, folder, model, device, prefer_directml):
    with Encoder(model["architecture"], device, prefer_directml=prefer_directml) as encoder:
        if model.get("encoderSha256") != encoder.digest:
            raise ValueError("Modelin dondurulmuş kodlayıcı özeti eşleşmedi.")
        result = outputs(folder, infer_scores(rgb, encoder, inference(path)), valid, meta, model["threshold"])
        return {**result, "tile": SIZE, "device": "DmlExecutionProvider" if encoder.direct else result["device"],
                "accelerator": encoder.measurements()}
