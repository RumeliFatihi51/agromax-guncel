"""Frozen DINOv2 RGB features for the AgroMax segmentation head."""
import hashlib
import os
from pathlib import Path
import threading

import numpy as np
import onnxruntime as ort
from safetensors.torch import load_file
import timm
import torch
from torch.nn import functional as F

from imagery import sha256

SIZE = 512
BACKBONES = {
    "dinov2-large": ("vit_large_patch14_dinov2.lvd142m", "AGROMAX_DINO_LARGE"),
    "dinov2-base": ("vit_base_patch14_dinov2.lvd142m", "AGROMAX_DINO_BASE"),
}


BACKBONE_HASHES = {
    "dinov2-large": "0424a5d1b515278cba3c6640ccbeaacc41de59d3a93df0dd5e494285eea2b355",
    "dinov2-base": "55cbb5d887b336d430e649c277b85a1429e724871f9d02ac16203235886d8c7b",
}


class Encoder:
    def __init__(self, name, device, prefer_directml=False):
        model, key = BACKBONES[name]
        file = Path(os.environ.get(key, ""))
        self.digest = os.environ.get(key + "_SHA256", "")
        if not file.is_file() or self.digest != BACKBONE_HASHES[name] or sha256(file) != self.digest:
            raise ValueError(f"{name} için doğrulanmış SafeTensors ağırlığı gerekli.")
        self.name, self.device = name, device
        self.direct = None
        direct_file = os.environ.get(key + "_DML")
        if prefer_directml and device.type == "cpu" and direct_file and "DmlExecutionProvider" in ort.get_available_providers():
            path = Path(direct_file)
            self.export_digest = os.environ.get(key + "_DML_SHA256", "")
            if not path.is_file() or not self.export_digest or sha256(path) != self.export_digest:
                raise ValueError(f"{name} için DirectML kodlayıcı özeti eşleşmedi.")
            self.channels = 1024 if name == "dinov2-large" else 768
            try:
                self.direct = DirectEncoder(path)
                return
            except DeviceMemoryPressure:
                raise
            except (RuntimeError, OSError, ort.capi.onnxruntime_pybind11_state.Fail):
                self.direct = None
        self.dtype = torch.float16 if device.type == "cuda" else torch.float32
        self.encoder = timm.create_model(model, dynamic_img_size=True, pretrained=False)
        state = load_file(str(file))
        self.encoder.load_state_dict(state, strict=True)
        del state
        self.encoder = self.encoder.requires_grad_(False).eval().to(device, dtype=self.dtype)
        self.channels = self.encoder.num_features

    @torch.no_grad()
    def features(self, rgb):
        if self.direct:
            x = normalized_rgb(rgb)
            return torch.from_numpy(self.direct.encode(x.numpy().astype(np.float16)))
        return self.forward(pixel_input(rgb)).float().cpu()

    def forward(self, pixels):
        x = pixels.to(self.device, dtype=self.dtype)
        mean = x.new_tensor([.485, .456, .406])[None, :, None, None]
        std = x.new_tensor([.229, .224, .225])[None, :, None, None]
        x = F.interpolate(x, size=(504, 504), mode="bilinear", align_corners=False)
        tokens = self.encoder.forward_features((x - mean) / std)
        tokens = tokens[:, self.encoder.num_prefix_tokens:]
        return tokens.reshape(1, 36, 36, self.channels).permute(0, 3, 1, 2).float()

    def freeze_export_grid(self):
        """Keep the exact antialiased position grid for the fixed 504px encoder input."""
        model = self.encoder
        if not model.dynamic_img_size:
            return
        # timm computes the same bicubic/antialiased interpolation as
        # _pos_embed, but now once outside the ONNX tracing graph.
        with torch.no_grad():
            model.set_input_size(img_size=(504, 504))
        model.dynamic_img_size = False
        model.patch_embed.flatten = True
        model.patch_embed.strict_img_size = True

    def explicit_export_attention(self):
        """Use the same QK^T/softmax/V computation in PyTorch and ONNX."""
        for block in self.encoder.blocks:
            block.attn.fused_attn = False

    def measurements(self):
        return {**self.direct.measurements(), "encoderOnnxSha256": self.export_digest} if self.direct else profile(self.device)

    def __enter__(self):
        return self

    def __exit__(self, *_error):
        self.close()

    def close(self):
        if self.direct:
            self.direct.close()
            self.direct = None
        if hasattr(self, "encoder"):
            self.encoder = None


def normalized_rgb(rgb):
    x = torch.from_numpy(np.asarray(rgb).copy())[None].float() / 255
    mean = x.new_tensor([.485, .456, .406])[None, :, None, None]
    std = x.new_tensor([.229, .224, .225])[None, :, None, None]
    return (F.interpolate(x, size=(504, 504), mode="bilinear", align_corners=False) - mean) / std


class DeviceMemoryPressure(RuntimeError):
    pass


def raise_if_memory_error(error):
    text = str(error).lower()
    if any(reason in text for reason in ("8007000e", "e_outofmemory", "out of memory",
                                         "not enough memory", "allocation failed")):
        raise DeviceMemoryPressure("DirectML ekran belleği tahsis edilemedi.") from error


class DirectEncoder:
    def __init__(self, path):
        from dxgi_meter import Meter
        self.maximum = min(3072, int(os.environ.get("AGROMAX_DINO_DEVICE_CAP_MIB", "3072"))) * 1024 ** 2
        if self.maximum <= 0:
            raise ValueError("DirectML ekran belleği sınırı pozitif olmalı.")
        self.meter = Meter()
        self.session = None
        self.stop = threading.Event()
        self.lock = threading.Lock()
        self.sampler = None
        self.peak = 0
        self.minimum_budget = self.meter.dedicated
        self.samples = 0
        try:
            self.sample()
            self.check_budget()
            self.sampler = threading.Thread(target=self.measure, daemon=True)
            self.sampler.start()
            config = ort.SessionOptions()
            config.enable_mem_pattern = False
            config.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
            self.session = ort.InferenceSession(str(path), sess_options=config, providers=[
                ("DmlExecutionProvider", {"device_id": self.meter.index}), "CPUExecutionProvider"])
            self.check_budget()
        except Exception as error:
            self.close()
            raise_if_memory_error(error)
            raise

    def sample(self):
        current, budget = self.meter.sample()
        with self.lock:
            self.peak = max(self.peak, current)
            self.minimum_budget = min(self.minimum_budget, budget)
            self.samples += 1

    def measure(self):
        while not self.stop.wait(.015):
            try:
                self.sample()
            except RuntimeError:
                break

    def check_budget(self):
        with self.lock:
            limit = min(self.maximum, self.minimum_budget - 256 * 1024 ** 2)
            if self.peak >= limit:
                raise DeviceMemoryPressure(f"DirectML bellek sınırı aşıldı ({self.peak // 1048576} MiB / {limit // 1048576} MiB).")

    def encode(self, image):
        try:
            tokens = self.session.run(["tokens"], {"normalized_rgb": image})[0]
        except Exception as error:
            raise_if_memory_error(error)
            raise
        self.sample()
        self.check_budget()
        if not np.isfinite(tokens).all():
            raise ValueError("DINOv2 kodlayıcı sonlu olmayan değer üretti.")
        return tokens

    def measurements(self):
        return {"device": self.meter.name, "backend": "DirectML", "sampled": True,
                "peakDeviceBytes": self.peak, "peakAllocatedBytes": None,
                "minimumDeviceBudgetBytes": self.minimum_budget, "memorySamples": self.samples}

    def close(self):
        self.stop.set()
        if self.sampler:
            self.sampler.join()
        self.session = None
        self.meter.close()


def window_tiles(rgb, size=SIZE, step=384):
    edge = (size - step) // 2
    height, width = rgb.shape[1:]
    padded = np.pad(rgb, ((0, 0), (edge, edge + step), (edge, edge + step)), mode="edge")
    for y in range(0, height, step):
        for x in range(0, width, step):
            yield y, x, min(step, height - y), min(step, width - x), edge, padded[:, y:y+size, x:x+size]


class Head(torch.nn.Module):
    def __init__(self, channels):
        super().__init__()
        self.decode = torch.nn.Sequential(torch.nn.Conv2d(channels, 48, 1), torch.nn.ReLU(),
                                          torch.nn.Conv2d(48, 1, 1))
        self.detail = torch.nn.Sequential(torch.nn.Conv2d(3, 16, 3, padding=1), torch.nn.ReLU(),
                                          torch.nn.Conv2d(16, 1, 3, padding=1))

    def forward(self, tokens, rgb):
        return F.interpolate(self.decode(tokens), size=(SIZE, SIZE), mode="bilinear", align_corners=False) + self.detail(rgb)


class SpatialHead(Head):
    """Fuse adjacent patch features with higher-resolution RGB edges."""
    def __init__(self, channels):
        super().__init__(channels)
        self.context = torch.nn.Sequential(torch.nn.Conv2d(channels, 48, 1), torch.nn.GroupNorm(8, 48),
            torch.nn.GELU(), torch.nn.Conv2d(48, 48, 3, padding=1, groups=8), torch.nn.GELU(),
            torch.nn.Conv2d(48, 12, 1))
        self.edges = torch.nn.Conv2d(3, 12, 5, stride=4, padding=2)
        self.fuse = torch.nn.Sequential(torch.nn.Conv2d(24, 12, 3, padding=1), torch.nn.GELU(),
            torch.nn.Conv2d(12, 1, 1))

    def forward(self, tokens, rgb):
        edges = self.edges(rgb)
        context = F.interpolate(self.context(tokens), size=(128, 128), mode="bilinear", align_corners=False)
        residual = self.fuse(torch.cat((context, edges), dim=1))
        return super().forward(tokens, rgb) + F.interpolate(residual, size=(SIZE, SIZE), mode="bilinear", align_corners=False)


def spatial_loss(logits, labels):
    positives = labels.sum()
    weight = ((labels.numel() - positives) / positives.clamp_min(1)).sqrt().clamp(1, 8)
    probabilities = logits.sigmoid()
    bce = F.binary_cross_entropy_with_logits(logits, labels, reduction="none")
    pt = torch.where(labels > .5, probabilities, 1 - probabilities)
    focal = (bce * (1 - pt).square() * torch.where(labels > .5, weight, 1.)).mean()
    overlap = (2 * (probabilities * labels).sum() + 1) / (probabilities.sum() + positives + 1)
    return focal + .65 * (1 - overlap)


def pixel_input(tile):
    return torch.from_numpy(tile.copy())[None].float() / 255


def profile(device):
    if device.type != "cuda":
        return {"device": "cpu", "peakDeviceBytes": None, "peakAllocatedBytes": None}
    torch.cuda.synchronize(device)
    return {"device": torch.cuda.get_device_name(device), "peakDeviceBytes": torch.cuda.max_memory_reserved(device),
            "peakAllocatedBytes": torch.cuda.max_memory_allocated(device)}


def torch_device():
    if os.environ.get("AGROMAX_VISION_CPU_ONLY") == "1" or not torch.cuda.is_available():
        return torch.device("cpu")
    device = torch.device("cuda:0")
    free, total = torch.cuda.mem_get_info(device)
    ceiling = free - 256 * 1024 ** 2
    if os.environ.get("AGROMAX_VISION_CLOUD_CUDA") != "1":
        ceiling = min(3_221_225_472, ceiling)
    if ceiling < 256 * 1024 ** 2:
        raise RuntimeError("Ekran kartında güvenli çalışma alanı yetersiz.")
    torch.cuda.set_per_process_memory_fraction(ceiling / total, device)
    torch.cuda.reset_peak_memory_stats(device)
    return device


def model_digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()

