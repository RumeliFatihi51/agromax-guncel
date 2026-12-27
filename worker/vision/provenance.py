"""Permissive model provenance shared by worker and release tooling."""
import re
from urllib.parse import urlsplit

from hashlib import file_digest
from pathlib import Path


def sha256(path):
    with Path(path).open('rb') as stream:
        return file_digest(stream,'sha256').hexdigest()

SOURCES = {
    "rf-detr-small": "https://storage.googleapis.com/rfdetr/small_coco/checkpoint_best_regular.pth",
    "dinov2-large": "https://huggingface.co/timm/vit_large_patch14_dinov2.lvd142m/tree/4741e1cafbf45415e77074bb0cb42dba76c8684a",
    "dinov2-base": "https://huggingface.co/timm/vit_base_patch14_dinov2.lvd142m/tree/4685c99dabffe5affac90bd99dbffd25801ae58d",
    "weed-mobilenetv3-small-rgb-v1": "https://huggingface.co/timm/mobilenetv3_small_100.lamb_in1k/tree/76b303ec28c466e9df37f4745dfb7aef20ab87ae",
}


def provenance(architecture, path, *, directml_supported=False, min_vram_mb=0):
    return {
        "architecture": architecture, "license": "Apache-2.0",
        "source": SOURCES[architecture], "sha256": sha256(path),
        "input_size": 96 if architecture.startswith("weed-mobilenet") else 512,
        "min_vram_mb": min_vram_mb, "directml_supported": directml_supported,
    }


def validate_model(record, path=None):
    name = record.get("architecture")
    source = record.get("source")
    if record.get("license") != "Apache-2.0" or name not in SOURCES or source != SOURCES[name]:
        raise ValueError("Model mimarisi, lisansı veya yayımlayıcı kaynağı izinli değil.")
    digest = record.get("sha256")
    if not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise ValueError("Model SHA-256 alanı geçersiz.")
    size = 96 if name.startswith("weed-mobilenet") else 512
    if (record.get("input_size") != size or type(record.get("min_vram_mb")) is not int
            or not 0 <= record["min_vram_mb"] <= 131072 or type(record.get("directml_supported")) is not bool
            or (record["directml_supported"] and record["min_vram_mb"] == 0)):
        raise ValueError("Model donanım ve giriş bilgileri geçersiz.")
    if path is not None and sha256(path) != digest:
        raise ValueError("Model ağırlığı SHA-256 ile eşleşmiyor.")
    return record


def https_url(url):
    parts = urlsplit(url)
    if parts.scheme != "https" or not parts.hostname or parts.username or parts.password or parts.fragment:
        raise ValueError("Model dağıtımı için HTTPS adresi gerekli.")
    return parts
