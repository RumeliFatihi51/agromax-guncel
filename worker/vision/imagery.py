"""Bounded RGB orthomosaic input, parcel-aware tiles and geospatial outputs."""
import hashlib
import json
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.transform import array_bounds, from_bounds
from rasterio.features import geometry_mask, shapes, sieve
from rasterio.warp import reproject, Resampling, transform_bounds, transform_geom
from shapely.geometry import mapping, shape

TILE = 96
STEP = 64
EDGE = (TILE - STEP) // 2
MAX_PIXELS = 16_000_000


def sha256(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def raster_state(path, parcel, polygons=None):
    with rasterio.open(path, driver="GTiff") as image:
        if (image.driver != "GTiff" or not image.crs or image.count < 3 or
                image.width * image.height > MAX_PIXELS or min(image.width, image.height) < 16 or
                any(kind != "uint8" for kind in image.dtypes[:3]) or
                image.transform.is_identity or not image.transform.is_rectilinear or
                image.transform.a <= 0 or image.transform.e >= 0):
            raise ValueError("Geçerli koordinat sistemi, kuzey yönü, 8 bit RGB ve en fazla 16 milyon piksel gerekli.")
        rgb = image.read((1, 2, 3))
        valid = np.all(image.read_masks((1, 2, 3)) > 0, axis=0)
        profile = dict(width=image.width, height=image.height, crs=image.crs, transform=image.transform)
    size = (profile["height"], profile["width"])

    def to_raster(geometry):
        kind = shape(geometry)
        if kind.is_empty or not kind.is_valid:
            raise ValueError("Geçersiz parsel veya etiket geometrisi.")
        return transform_geom("EPSG:4326", profile["crs"], geometry)

    def area_mask(items):
        return geometry_mask([to_raster(row) for row in items], size, profile["transform"],
                             invert=True) if items else np.zeros(size, dtype=bool)

    valid &= area_mask([parcel])
    if np.count_nonzero(valid) < 64:
        raise ValueError("GeoTIFF parsel içinde yeterli geçerli piksel içermiyor.")
    rgb[:, ~valid] = 0
    if polygons is None:
        return rgb, valid, profile
    coverage = [f["geometry"] for f in polygons if f["properties"]["class"] == "reviewed"]
    weeds = [f["geometry"] for f in polygons if f["properties"]["class"] in ("weed", "target")]
    reviewed = area_mask(coverage) & valid
    weed = area_mask(weeds)
    if np.any(weed & ~reviewed):
        raise ValueError("Yabancı ot etiketi değerlendirilen geçerli alanın içinde olmalı.")
    if np.count_nonzero(reviewed) < 64:
        raise ValueError("Değerlendirilen etiket alanı çok küçük.")
    target = np.full(size, 255, dtype=np.uint8)
    target[reviewed] = weed[reviewed]
    return rgb, target, profile


def tiles(rgb):
    height, width = rgb.shape[1:]
    padded = np.pad(rgb, ((0, 0), (EDGE, EDGE + STEP), (EDGE, EDGE + STEP)))
    for row in range(0, height, STEP):
        for col in range(0, width, STEP):
            yield (row, col, min(STEP, height - row), min(STEP, width - col),
                   padded[:, row:row + TILE, col:col + TILE])


def predict(rgb, session):
    scores = np.zeros(rgb.shape[1:], dtype=np.float32)
    for row, col, height, width, tile in tiles(rgb):
        raw = session.run(["score"], {"rgb": tile[None].astype(np.float32) / 255})[0][0, 0]
        scores[row:row + height, col:col + width] = raw[EDGE:EDGE + height, EDGE:EDGE + width]
    return scores


def preview(folder, rgb, valid, profile):
    height, width = rgb.shape[1:]
    bounds = transform_bounds(profile["crs"], "EPSG:4326",
                              *array_bounds(height, width, profile["transform"]))
    scale = min(1, 720 / max(width, height))
    rw, rh = max(1, round(width * scale)), max(1, round(height * scale))
    preview = np.zeros((4, rh, rw), dtype=np.uint8)
    transform = from_bounds(*bounds, rw, rh)
    for source, target in zip([*rgb, valid.astype(np.uint8) * 255], preview):
        reproject(source, target, src_transform=profile["transform"], src_crs=profile["crs"],
                  dst_transform=transform, dst_crs="EPSG:4326", resampling=Resampling.nearest)
    Image.fromarray(np.moveaxis(preview, 0, -1)).save(folder / "preview.png")
    return bounds


def outputs(folder, scores, valid, profile, threshold, confidence_band=0.10):
    binary = (scores >= threshold) & valid
    filtered = sieve(binary.astype(np.uint8), size=6) == 1
    filtered &= valid
    mask = np.where(valid, filtered, 255).astype(np.uint8)
    with rasterio.open(folder / "mask.tif", "w", driver="GTiff", count=1, dtype="uint8",
                       nodata=255, compress="deflate", **profile) as image:
        image.write(mask, 1)
    found = []
    for geometry, _ in shapes(filtered.astype(np.uint8), mask=filtered, transform=profile["transform"]):
        polygon = shape(geometry)
        simplified = polygon.simplify(min(profile["transform"].a, -profile["transform"].e) * 0.7)
        found.append((polygon.area, mapping(simplified)))
    found.sort(key=lambda entry: entry[0], reverse=True)
    features = [{"type": "Feature",
                 "geometry": transform_geom(profile["crs"], "EPSG:4326", geometry, precision=9),
                 "properties": {"class": "weed_candidate"}}
                for _, geometry in found[:300]]
    (folder / "findings.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": features}),
                                            encoding="utf-8")
    return {
        "validPixels": int(np.count_nonzero(valid)),
        "weedPixels": int(np.count_nonzero(filtered)),
        "reviewPixels": int(np.count_nonzero(valid & (np.abs(scores - threshold) <= confidence_band))),
        "regions": len(found),
        "mappedRegions": len(features),
        "width": profile["width"], "height": profile["height"], "crs": profile["crs"].to_string(),
        "device": "CPUExecutionProvider", "tile": TILE,
    }
