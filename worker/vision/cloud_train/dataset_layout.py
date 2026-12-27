"""Validate agricultural training datasets without assigning invented labels or group identities."""
from collections import defaultdict
from datetime import date
from hashlib import sha256
from io import BytesIO
import json
from math import isfinite
from pathlib import Path
from zipfile import ZipFile

import numpy as np
from PIL import Image

from model_distribution import TASKS

SPLITS = ("train", "validation", "test")
DETECTION_TASKS = (*TASKS[-2:], "wheat_head")
from dataset_policy import PUBLIC_PRETRAINING, pretraining_source

SOURCES = {
    "ws_dino_weed_segmentation": "weed",
    "WeedsGalore": "weed",
    "maize_seedling_msdd_detection": "emergence",
    "wheat_rust": "disease",
    "folders": None,
    "coco": None,
}


def local(root, name):
    path = (root / name).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        raise ValueError(f"Veri dosyası eksik veya kök dışında: {name}")
    return path


def read_rgb(source):
    image = np.asarray(Image.open(source).convert("RGB"))
    if not 16 <= image.shape[0] <= 4096 or not 16 <= image.shape[1] <= 4096:
        raise ValueError("Kırpım boyutları 16–4096 piksel arasında olmalı.")
    return np.ascontiguousarray(image.transpose(2, 0, 1))


def labels(source, rgb, positive):
    mask = np.asarray(Image.open(source))
    if mask.ndim != 2 or mask.shape != rgb.shape[1:]:
        raise ValueError("Maske tek kanallı ve görüntüyle aynı boyutta olmalı.")
    classes = {0, 1, 2, 255} if positive == 2 else {0, 1, 255}
    if not set(np.unique(mask)).issubset(classes):
        raise ValueError("Maske sınıf kodları izinli değil.")
    return np.where(mask == 255, 255, mask == positive).astype(np.uint8)


def decode_boxes(values, rgb):
    if not isinstance(values, list) or len(values) > 4000:
        raise ValueError("Tespit kutusu listesi geçersiz.")
    output = []
    for record in values:
        if not isinstance(record, list) or len(record) != 4 or any(
            type(value) not in (int, float) or not isfinite(value) for value in record
        ):
            raise ValueError("Kutu dört sonlu piksel değeri içermeli.")
        x, y, w, h = record
        if min(x,y) < 0 or min(w,h) < 2 or x+w > rgb.shape[2] or y+h > rgb.shape[1]:
            raise ValueError("Kutu görüntü dışına çıkıyor veya iki pikselden küçük.")
        output.append((x,y,x+w,y+h))
    return np.asarray(output, dtype=np.float64).reshape(-1, 4)


def weeds_bands(table):
    groups = defaultdict(dict)
    for row in table.to_pylist():
        path = row["mask"]["path"]
        if row["band"] in ("R","G","B"):
            if row["band"] in groups[path]:
                raise ValueError("WeedsGalore görüntü bandı mükerrer.")
            groups[path][row["band"]] = row
    return groups


def parquet_assets(table, source, index, bands):
    if source == "WeedsGalore":
        group = bands.get(str(index), {})
        if set(group) != {"R", "G", "B"}:
            raise ValueError("WeedsGalore sahnesi için R, G ve B birlikte gerekli.")
        if len({row["split"] for row in group.values()}) != 1:
            raise ValueError("Bir sahnenin bantları farklı gruplara ayrılamaz.")
        row = group["R"]
        masks = [np.asarray(Image.open(BytesIO(group[band]["mask"]["bytes"]))) for band in "RGB"]
        if not (np.array_equal(masks[0], masks[1]) and np.array_equal(masks[0], masks[2])):
            raise ValueError("WeedsGalore renk bantlarının etiketleri farklı.")
        binary = np.where(masks[0] == 255, 255, (masks[0] > 1) * 2).astype(np.uint8)
        mask_bytes = BytesIO()
        Image.fromarray(binary).save(mask_bytes, format="PNG")
        mask_bytes.seek(0)
        raw = np.stack([np.asarray(Image.open(BytesIO(group[band]["image"]["bytes"]))) for band in "RGB"])
        if raw.ndim != 3 or any(not 16 <= length <= 4096 for length in raw.shape[1:]):
            raise ValueError("WeedsGalore bantları tek kanallı ve geçerli boyutta olmalı.")
        low, high = np.percentile(raw, (1, 99.5))
        if high <= low:
            raise ValueError("WeedsGalore bant aralığı geçersiz.")
        rgb = np.clip((raw-low)/(high-low)*255, 0, 255).astype(np.uint8)
        return rgb, mask_bytes, row["split"], None, row.get("date")
    if type(index) is not int or not 0 <= index < len(table):
        raise ValueError("Parquet sıra numarası geçersiz.")
    row = table.slice(index, 1).to_pylist()[0]
    rgb = read_rgb(BytesIO(row["image"]["bytes"]))
    if source == "maize_seedling_msdd_detection":
        objects = row["objects"]
        boxes = objects["bbox"] if isinstance(objects, dict) else [item["bbox"] for item in objects]
        return rgb, boxes, row["split"], str(row["source_video"]), row.get("flight_date")
    return rgb, BytesIO(row["mask"]["bytes"]), row["split"], None, row.get("date")


def load_dataset(path, task):
    root = path.resolve().parent
    spec = json.loads(path.read_text(encoding="utf-8"))
    source = spec.get("format")
    pretraining = pretraining_source(spec, task)
    if task not in (*TASKS, "wheat_head") or (task == "wheat_head" and not pretraining) or spec.get("task") != task or source not in SOURCES or SOURCES[source] not in (None, task):
        raise ValueError("Veri seti biçimi ve görev uyumsuz.")
    rows = spec.get("samples", [])
    if not isinstance(rows, list) or not 3 <= len(rows) <= 2000:
        raise ValueError("Veri bildirimi 3–2000 etiketli örnek içermeli.")
    parquet = None
    if source not in ("coco", "folders", "wheat_rust"):
        import pyarrow.parquet as pq
        parquet = pq.read_table(local(root, spec["parquet"]))
    bands = weeds_bands(parquet) if source == "WeedsGalore" else None
    coco = None
    if source == "coco":
        coco = json.loads(local(root, spec["annotations"]).read_text(encoding="utf-8"))
        if len(coco.get("categories", [])) != 1 or task not in DETECTION_TASKS:
            raise ValueError("COCO tespit verisinde tek hedef kategori gerekli.")
        category = coco["categories"][0]["id"]
        ids = {entry["id"]: entry for entry in coco["images"]}
        by_image = defaultdict(list)
        if len(ids) != len(coco["images"]):
            raise ValueError("COCO görüntü kimliği mükerrer.")
        for ann in coco["annotations"]:
            if ann["category_id"] != category or ann["image_id"] not in ids or ann.get("iscrowd", 0):
                raise ValueError("COCO sınıfı, görüntüsü veya grup kutusu geçersiz.")
            by_image[ann["image_id"]].append(ann["bbox"])

    partitions = {name: [] for name in SPLITS}
    split_dates = defaultdict(list)
    groups, fingerprints = {}, set()
    total_pixels = 0
    for row in rows:
        split = row["split"]
        field, flight = row.get("field_group"), row.get("flight_group")
        captured = date.fromisoformat(row["captured_on"]) if row.get("captured_on") else None
        if split not in SPLITS:
            raise ValueError("Invalid split.")
        if pretraining:
            # Provider partition is recorded independently from the actual site or flight.
            # Unknown acquisition fields remain null. Never treat this as field acceptance.
            group = row.get("split_group")
            if not isinstance(group,str) or not group.strip() or row.get("source_split") != split:
                raise ValueError("Public pretraining requires a source partition and grouping.")
            keys = [("source",group)]
            field = group
        else:
            if not isinstance(field,str) or not field.strip() or not isinstance(flight,str) or not flight.strip() or captured is None:
                raise ValueError("Her örnek için parsel, uçuş ve veri bölümü gerekli.")
            keys = [("field",field),("flight",flight)]
        split_dates[split].append(captured)
        for key in keys:
            if groups.setdefault(key, split) != split:
                raise ValueError("Aynı parsel veya uçuş iki veri bölümünde kullanılamaz.")

        if source == "coco":
            entry = ids[row["image_id"]]
            rgb = read_rgb(local(root, entry["file_name"]))
            if (entry["height"], entry["width"]) != rgb.shape[1:]:
                raise ValueError("COCO görüntü boyutları dosyayla uyuşmuyor.")
            raw = by_image[entry["id"]]
        elif source == "wheat_rust" and "archive" in spec:
            from wheat_rust_benchmark import pairs, read
            archive_path = local(root, spec["archive"])
            with ZipFile(archive_path) as archive:
                try:
                    record = pairs(archive)["test" if split == "test" else "train"][row["row"]]
                except KeyError as error:
                    raise ValueError("Pas örneği özgün arşiv bölümünde bulunamadı.") from error
                if any(archive.getinfo(name).file_size > 32 * 1024**2 for name in record.values()):
                    raise ValueError("Pas örneğinin arşiv dosyası sınırı aşıldı.")
                decoded = read(archive, record)
            if decoded is None:
                raise ValueError("Pas maskesi ve görüntü boyutları uyuşmuyor.")
            rgb, rust_mask, _ = decoded
            raw = BytesIO()
            Image.fromarray(rust_mask).save(raw, format="PNG")
            raw.seek(0)
        elif source == "folders" or source == "wheat_rust":
            rgb = read_rgb(local(root, row["image"]))
            raw = row.get("boxes") if task in DETECTION_TASKS else local(root, row["mask"])
        else:
            rgb, raw, original, provider_group, provider_date = parquet_assets(parquet, source, row["row"], bands)
            if provider_date and str(provider_date)[:10] != str(captured):
                raise ValueError("Kaynak gözlem tarihi veri bildirimi ile uyuşmuyor.")
            mapped = {"val":"validation", "valid":"validation"}.get(original, original)
            if split != mapped and not (mapped == "trainval" and split in SPLITS[:2]):
                raise ValueError("Kaynak sağlayıcının ayrılmış test grubu değiştirilemez.")
            if provider_group and groups.setdefault(("provider", provider_group), split) != split:
                raise ValueError("Kaynak uçuş iki ayrı bölüme yayıldı.")

        fingerprint = sha256(rgb.tobytes()).hexdigest()
        if fingerprint in fingerprints:
            raise ValueError("Aynı görüntü iki kez kaydedilmiş.")
        fingerprints.add(fingerprint)
        total_pixels += rgb.shape[1]*rgb.shape[2]
        if total_pixels > 120_000_000:
            raise ValueError("Bulut koşumu 120 milyon etiketli kaynak pikseli sınırını aştı.")
        if task in DETECTION_TASKS:
            boxes = decode_boxes(raw, rgb)
            partitions[split].append((split, rgb, np.ones(rgb.shape[1:], bool), boxes, field))
        else:
            mask = labels(raw, rgb, positive=2 if source in ("ws_dino_weed_segmentation","WeedsGalore") else 1)
            partitions[split].append((field,rgb,mask))
    if any(not dates for dates in (split_dates.get(name) for name in SPLITS)):
        raise ValueError("Üç veri bölümünün de ayrı örnekleri gerekli.")
    if not pretraining and max(split_dates["train"]+split_dates["validation"]) >= min(split_dates["test"]):
        raise ValueError("Bağımsız test gözlemleri eğitim ve doğrulamadan ileri tarihli olmalı.")
    if task in DETECTION_TASKS and any(not any(len(row[3]) for row in part) for part in partitions.values()):
        raise ValueError("Her veri bölümünde en az bir etiketli tespit kutusu gerekli.")
    return partitions
