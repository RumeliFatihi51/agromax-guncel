"""Small external UAV benchmark. Does not register the model in the application."""
import io
import json
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image
import pyarrow.parquet as pq
import torch
from torch.nn import functional as F

from dino import Encoder, Head, SpatialHead, pixel_input, spatial_loss, torch_device
from model import combine, counts

torch.set_num_threads(5)
torch.manual_seed(801)
source, report = map(Path, sys.argv[1:3])
device = torch_device()
encoder = Encoder("dinov2-large", device, prefer_directml="--directml" in sys.argv[3:])
advanced = "--advanced" in sys.argv[3:]
enhanced = "--enhanced" in sys.argv[3:]
model = (SpatialHead if enhanced else Head)(encoder.channels)
optimizer = torch.optim.AdamW(model.parameters(), lr=.002)
rows = pq.read_table(source).to_pylist()
labeled = []
raw = {"train": [], "validation": [], "test": []}
size = 512
start = time.perf_counter()
for index, row in enumerate(rows):
    mask = Image.open(io.BytesIO(row["mask"]["bytes"]))
    rgb = Image.open(io.BytesIO(row["image"]["bytes"]))
    w, h = rgb.size
    assert mask.size == rgb.size
    x, y = (w-size)//2, (h-size)//2
    positions = [(x,y)]
    split = ("train" if index < 10 else "validation") if row["split"] == "trainval" else "test"
    if enhanced and split == "train":
        # Search only training masks. Preserve one center and sample
        # three separate weed-rich tiles at the original UAV resolution.
        ranked = sorted(((int((np.asarray(mask.crop((xx, yy, xx+size, yy+size))) == 2).sum()), xx, yy)
            for yy in range(0, h-size+1, size) for xx in range(0, w-size+1, size)), reverse=True)
        positions += [(xx, yy) for count, xx, yy in ranked if count >= 32 and (xx,yy) != (x,y)][:3]
    for xx, yy in positions:
        patch = (xx, yy, xx+size, yy+size)
        label = np.asarray(mask.crop(patch))
        if not set(np.unique(label)).issubset({0,1,2}):
            raise ValueError("Unexpected published mask labels")
        image = np.asarray(rgb.crop(patch).convert("RGB")).transpose(2,0,1)
        target = (label == 2).astype(np.uint8)
        raw[split].append((str(index), image, target))
        if not advanced or split != "train":
            labeled.append((index,split,encoder.features(image),pixel_input(image),target))
        else:
            labeled.append((index,split,None,None,target))
train, validation, test = ([item for item in labeled if item[1] == split] for split in ("train", "validation", "test"))
assert sum(y.sum() for _,_,_,_,y in train)>0 and sum(y.sum() for _,_,_,_,y in test)>0
rng = np.random.default_rng(801)
if advanced:
    from dino_tasks import fit_head
    model, _, _, losses, best_epoch = fit_head(raw, encoder, seed=801, epochs=16, mode="frozen")
for _ in range(0 if advanced else 16):
    for index in (rng.permutation(len(train)) if enhanced else range(len(train))):
        _,_,tokens,rgb,y = train[index]
        truth = torch.from_numpy(y).float()
        prediction = model(tokens,rgb)[0,0]
        weight = torch.tensor(min(18.,max(1.,truth.numel()/max(1.,truth.sum().item())-1)))
        loss = spatial_loss(prediction, truth) if enhanced else F.binary_cross_entropy_with_logits(prediction,truth,pos_weight=weight)
        optimizer.zero_grad()
        loss.backward()
        optimizer.step()


def boundary(a):
    x = torch.from_numpy(a.astype(np.float32))[None,None]
    return (F.max_pool2d(x,3,1,1) - (-F.max_pool2d(-x,3,1,1)) > 0)[0,0]


def boundary_matches(pred, truth):
    a,b = boundary(pred), boundary(truth)
    pad_a = F.max_pool2d(a.float()[None,None],5,1,2)[0,0].bool()
    pad_b = F.max_pool2d(b.float()[None,None],5,1,2)[0,0].bool()
    return [int((a & pad_b).sum()),int(a.sum()),int((b & pad_a).sum()),int(b.sum())]


with torch.inference_mode():
    predictions = lambda subset: [(index,torch.sigmoid(model(tokens,rgb))[0,0].numpy(),y)
                                  for index,_,tokens,rgb,y in subset]
    calibration=predictions(validation)
    threshold=max(tuple(np.arange(.15, .86, .05)) if enhanced else (.30,.40,.50,.60,.70),
                  key=lambda t: combine([counts(x,y,t) for _,x,y in calibration])["iou"])
    test_rows=predictions(test)
boundaries=np.sum([boundary_matches(x>=threshold,y>0) for _,x,y in test_rows],axis=0)
precision=boundaries[0]/max(1,boundaries[1])
recall=boundaries[2]/max(1,boundaries[3])
result={"dataset":"Project-AgML/ws_dino_weed_segmentation", "evaluation":"one 512x512 centered crop per image; original test split retained",
        "classMapping":{"weed":2},"trainImages":len({row[0] for row in train}),"trainingTiles":len(train),
        "validationImages":len(validation),"testImages":len(test),
        "head":"spatial-focal-dice" if advanced else "spatial-rgb-dice" if enhanced else "classic",
        "fit": {"bestEpoch": best_epoch, "loss": losses} if advanced else None,
        "model":"frozen DINOv2 Large + AgroMax head","backboneSha256":encoder.digest, "threshold":threshold,
        "pixelMetrics":combine([counts(x,y,threshold) for _,x,y in test_rows]),
        "boundaryF1At2Px":float(2*precision*recall/max(1e-10,precision+recall)),
        "hardware":encoder.measurements(),"durationSeconds":round(time.perf_counter()-start,3),
        "perImage":[{"index":index,**combine([counts(x,y,threshold)])} for index,x,y in test_rows]}
if enhanced:
    from safetensors.torch import save_file
    from dino_tasks import Export
    out = report.with_suffix(".onnx")
    save_file(model.state_dict(), str(report.with_suffix(".safetensors")))
    example = train[0][2:4] if not advanced else (encoder.features(raw["test"][0][1]), pixel_input(raw["test"][0][1]))
    torch.onnx.export(Export(model).eval(), example, str(out), input_names=["tokens", "rgb"],
                      output_names=["score"], opset_version=17, dynamo=False)
encoder.close()
report.write_text(json.dumps(result,indent=2),encoding="utf-8")
print(json.dumps(result),flush=True)
