"""Provision an administrator-approved, signed manifest into a private cache."""
import base64
from datetime import datetime, timezone
from functools import lru_cache
import json
import os
from pathlib import Path
import tempfile

import requests

from imagery import sha256
from provenance import https_url, validate_model

TASKS = ("weed", "disease", "stress", "frost", "hail", "flood", "emergence", "row_gap")
ARCH_RANK = {"dinov2-large": 2, "dinov2-base": 1, "rf-detr-small": 1, "weed-mobilenetv3-small-rgb-v1": 0}
MAX_MODEL_BYTES = 3 * 1024**3


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()


def verify_manifest(envelope, public_key, *, now=None):
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

    if not isinstance(envelope, dict) or set(envelope) != {"manifest", "signature"}:
        raise ValueError("İmzalı model bildirimi biçimi geçersiz.")
    payload = envelope["manifest"]
    Ed25519PublicKey.from_public_bytes(base64.b64decode(public_key, validate=True)).verify(
        base64.b64decode(envelope["signature"], validate=True), canonical(payload))
    if (payload.get("version") != 1 or not isinstance(payload.get("models"), list)
            or not 1 <= len(payload["models"]) <= 80):
        raise ValueError("Model bildirimi sürümü veya kayıt sayısı geçersiz.")
    expires = datetime.fromisoformat(payload["expires_at"])
    if expires <= (now or datetime.now(timezone.utc)):
        raise ValueError("Model dağıtım bildiriminin süresi doldu.")
    identities = set()
    for entry in payload["models"]:
        validate_model(entry["model"])
        architecture = entry["model"]["architecture"]
        kind, task = entry["kind"], entry.get("task")
        if kind == "field-model":
            if (task not in TASKS or (task in TASKS[-2:]) != (architecture == "rf-detr-small")
                    or architecture.startswith("weed-mobilenet") or entry.get("approved") is not True):
                raise ValueError("Yayınlanan modelin görev veya onayı geçersiz.")
            evaluation = entry.get("evaluation_sha256", "")
            if not isinstance(evaluation, str) or len(evaluation) != 64 or any(c not in "0123456789abcdef" for c in evaluation):
                raise ValueError("Yayınlanan modelin değerlendirme özeti eksik.")
        elif kind == "training-seed":
            if task is not None or architecture != "rf-detr-small":
                raise ValueError("Eğitim başlangıç ağırlığı tanımı geçersiz.")
        elif kind in ("backbone", "backbone-directml"):
            if task is not None or not architecture.startswith("dinov2-"):
                raise ValueError("DINOv2 gövde tanımı geçersiz.")
            if kind == "backbone-directml" and not entry["model"]["directml_supported"]:
                raise ValueError("DirectML gövdesi doğrulanmamış.")
        else:
            raise ValueError("Model türü geçersiz.")
        if type(entry["bytes"]) is not int or not 0 < entry["bytes"] <= MAX_MODEL_BYTES:
            raise ValueError("Model dosyası boyutu geçersiz.")
        identity = (kind, task, architecture, entry["model"]["directml_supported"])
        if identity in identities:
            raise ValueError("Model bildirimi aynı donanım hedefi için mükerrer kayıt içeriyor.")
        identities.add(identity)
        https_url(entry["url"])
    return payload


def hardware():
    import torch
    import onnxruntime as ort

    if os.name == "nt":
        import ctypes as c
        values = (c.c_ulonglong * 8)()
        values[0] = c.sizeof(values)
        ram = values[1] // 2**20 if c.windll.kernel32.GlobalMemoryStatusEx(c.byref(values)) else 0
    else:
        ram = os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE") // 2**20
    if torch.cuda.is_available():
        free, _ = torch.cuda.mem_get_info()
        return {"backend": "cuda", "vram_mb": free // 2**20, "ram_mb": ram}
    if "DmlExecutionProvider" in ort.get_available_providers():
        from dxgi_meter import Meter
        try:
            meter = Meter()
            try:
                used, budget = meter.sample()
                return {"backend": "directml", "vram_mb": max(0, budget-used) // 2**20, "ram_mb": ram}
            finally:
                meter.close()
        except RuntimeError:
            pass
    return {"backend": "cpu", "vram_mb": 0, "ram_mb": ram}


def select_models(models, caps):
    selected = {}
    for entry in models:
        model = entry["model"]
        architecture = model["architecture"]
        ram_floor = 2400 if architecture == "dinov2-large" else 800
        if caps["ram_mb"] < max(ram_floor, (entry["bytes"] * 3) // 2**20):
            continue
        kind = entry["kind"]
        uses_gpu = model["min_vram_mb"] > 0
        if uses_gpu and (caps["backend"] == "cpu" or caps["vram_mb"] < model["min_vram_mb"]
                         or (caps["backend"] == "directml" and not model["directml_supported"])):
            continue
        if kind == "backbone-directml" and caps["backend"] != "directml":
            continue
        key = (kind, entry.get("task"))
        rank = (ARCH_RANK[architecture], uses_gpu, model["min_vram_mb"])
        if key not in selected or rank > selected[key][0]:
            selected[key] = rank, entry
    # The DirectML export must use the exact same backbone family as the retained source.
    base = selected.get(("backbone", None))
    direct = selected.get(("backbone-directml", None))
    if direct and base and direct[1]["model"]["architecture"] != base[1]["model"]["architecture"]:
        match = next((entry for entry in models if entry["kind"] == "backbone"
                      and entry["model"]["architecture"] == direct[1]["model"]["architecture"]), None)
        if match:
            selected[("backbone", None)] = (direct[0], match)
        else:
            selected.pop(("backbone-directml", None))
    return [entry for _, entry in selected.values()]


def fetch(entry, cache):
    cache.mkdir(parents=True, exist_ok=True)
    digest = entry["model"]["sha256"]
    extension = {"training-seed": ".pth", "backbone": ".safetensors",
                 "backbone-directml": ".onnx", "field-model": ".onnx"}
    destination = cache / (digest + extension[entry["kind"]])
    if destination.is_file() and destination.stat().st_size == entry["bytes"] and sha256(destination) == digest:
        return destination
    temporary = None
    try:
        with requests.get(entry["url"], stream=True, timeout=(10, 60), allow_redirects=False) as response:
            if response.status_code != 200:
                raise ValueError("Model dosyası indirilemedi.")
            with tempfile.NamedTemporaryFile(dir=cache, delete=False) as out:
                temporary = Path(out.name)
                size = 0
                for chunk in response.iter_content(1024**2):
                    size += len(chunk)
                    if size > entry["bytes"]:
                        raise ValueError("Model dosyası bildirimdeki boyutu aşıyor.")
                    out.write(chunk)
        if size != entry["bytes"]:
            raise ValueError("Model dosyası eksik.")
        validate_model(entry["model"], temporary)
        temporary.replace(destination)
        return destination
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


@lru_cache(maxsize=1)
def provision():
    url, public, cache = (os.environ.get(key) for key in ("AGROMAX_VISION_MANIFEST_URL",
                          "AGROMAX_VISION_MANIFEST_PUBLIC_KEY", "AGROMAX_VISION_MODEL_CACHE"))
    if not any((url, public)):
        return "unconfigured"
    if not all((url, public, cache)):
        raise ValueError("Model bildirimi adresi, açık anahtar ve önbellek yolu birlikte yapılandırılmalı.")
    https_url(url)
    with requests.get(url, timeout=(5, 15), stream=True, allow_redirects=False) as response:
        if response.status_code != 200:
            raise ValueError("Model bildirimi alınamadı.")
        data = bytearray()
        for chunk in response.iter_content(65536):
            data.extend(chunk)
            if len(data) > 256 * 1024:
                raise ValueError("Model bildirimi çok büyük.")
    payload = verify_manifest(json.loads(data), public)
    selections = select_models(payload["models"], hardware())
    for entry in selections:
        path = fetch(entry, Path(cache))
        model, kind = entry["model"], entry["kind"]
        if kind == "training-seed":
            os.environ["AGROMAX_RFDETR_SMALL"] = str(path)
        elif kind in ("backbone", "backbone-directml"):
            key = "AGROMAX_DINO_" + model["architecture"].split("-")[-1].upper()
            if kind == "backbone-directml":
                key += "_DML"
            else:
                os.environ["AGROMAX_DINO_PREFERRED"] = model["architecture"]
            os.environ[key] = str(path)
            os.environ[key+"_SHA256"] = model["sha256"]
    return "verified"


def cached_artifact(root, file, metadata):
    from model import verified
    try:
        path = verified(root, file)
    except ValueError:
        cache = os.environ.get("AGROMAX_VISION_MODEL_CACHE")
        if not cache or metadata is None or file.get("sha256") != metadata.get("sha256"):
            raise
        validate_model(metadata)
        path = Path(cache) / (metadata["sha256"] + ".onnx")
        if not path.is_file():
            raise
    if metadata is not None:
        validate_model(metadata, path)
    return path
