"""Independent synthetic rasters for exercising the pipeline. Not agronomic data."""
import json
from pathlib import Path
import sys

import numpy as np
import rasterio
from rasterio.transform import from_bounds

folder = Path(sys.argv[1])
folder.mkdir(parents=True, exist_ok=True)
cases = [
    ("boot", "train", False),
    ("calibration", "validation", True),
    ("holdout-a", "test", True),
    ("holdout-b", "test", True),
    ("correction", "train", True),
]
manifest = []
for i, (name, split, extra) in enumerate(cases):
    rng = np.random.default_rng(991 + i)
    west, south = 27.4 + 0.03 * i, 38.5 + 0.01 * i
    step, n = .0000015, 128
    east, north = west + n * step, south + n * step

    def rectangle(x0, y0, x1, y1):
        return {"type": "Polygon", "coordinates": [[
            [west+x0*step, north-y0*step], [west+x1*step, north-y0*step],
            [west+x1*step, north-y1*step], [west+x0*step, north-y1*step],
            [west+x0*step, north-y0*step]]]}

    parcel = rectangle(0, 0, n, n)
    rgb = np.broadcast_to(np.array([86, 72, 50], dtype=np.float32)[:, None, None], (3, n, n)).copy()
    for start in (12, 35, 58, 82, 105):
        rgb[:, start:start+5, :] = np.array([55, 135, 57])[:, None, None]
    patches = [((17+i, 18, 36+i, 37), [218, 60, 40]), ((84, 67-i, 106, 88-i), [215, 63, 41])]
    if extra:
        patches.extend([((44, 84-i, 65, 110-i), [93, 37, 225]), ((81-i, 23, 99-i, 41), [110, 48, 197])])
    for (x0, y0, x1, y1), color in patches:
        rgb[:, y0:y1, x0:x1] = np.array(color)[:, None, None]
    rgb += rng.normal(0, 5, rgb.shape)
    valid = np.full((n, n), 255, dtype=np.uint8)
    valid[:4, :] = 0
    with rasterio.open(folder / (name + ".tif"), "w", driver="GTiff", crs="EPSG:4326",
                       width=n, height=n, transform=from_bounds(west, south, east, north, n, n),
                       count=3, dtype="uint8") as dst:
        dst.write(np.clip(rgb, 0, 255).astype(np.uint8))
        dst.write_mask(valid)
    features = [{"type": "Feature", "geometry": rectangle(4, 5, n-4, n-4),
                 "properties": {"class": "reviewed"}}]
    features += [{"type": "Feature", "geometry": rectangle(*corners), "properties": {"class": "weed"}}
                 for corners, _ in patches]
    manifest.append({"name": name, "geometry": parcel, "features": features, "split": split})
(folder / "fixture.json").write_text(json.dumps(manifest), encoding="utf-8")
