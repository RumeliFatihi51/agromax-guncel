"""Instrument one YOLO11m ONNX smoke test, using an external drone image."""
import argparse
import json
from pathlib import Path
import threading
import time

import numpy as np
import onnxruntime as ort

from dxgi_meter import Meter

args = argparse.ArgumentParser()
args.add_argument("model")
args.add_argument("tile")
args.add_argument("output")
args.add_argument("--dino", action="store_true")
options = args.parse_args()
meter = Meter()
readings = [meter.sample()]
stop = threading.Event()


def sample():
    while not stop.wait(.015):
        readings.append(meter.sample())


sampler=threading.Thread(target=sample)
sampler.start()
try:
    config=ort.SessionOptions()
    config.enable_mem_pattern=False
    config.execution_mode=ort.ExecutionMode.ORT_SEQUENTIAL
    config.enable_profiling=True
    t0=time.perf_counter()
    session=ort.InferenceSession(options.model,sess_options=config,
             providers=[("DmlExecutionProvider",{"device_id":meter.index}),"CPUExecutionProvider"])
    load=time.perf_counter()-t0
    x=np.load(options.tile)
    if options.dino:
        from PIL import Image
        rgb = Image.fromarray(np.moveaxis((x[0]*255).round().astype(np.uint8),0,-1))
        values = np.moveaxis(np.asarray(rgb.resize((504,504),Image.Resampling.BILINEAR)), -1, 0) / 255.
        mean = np.array([.485,.456,.406])[:,None,None]
        std = np.array([.229,.224,.225])[:,None,None]
        x = ((values - mean) / std)[None].astype(np.float16)
    durations=[]
    for i in range(12):
        start=time.perf_counter()
        output = session.run(None,{session.get_inputs()[0].name:x})
        if not np.isfinite(output[0]).all():
            raise RuntimeError("Non-finite accelerator output.")
        durations.append(time.perf_counter()-start)
        readings.append(meter.sample())
    profile=Path(session.end_profiling())
    providers={}
    for event in json.loads(profile.read_text()):
        provider=event.get("args",{}).get("provider")
        if provider:
            providers[provider]=providers.get(provider,0)+1
    profile.unlink()
    evidence={"adapter":meter.name,"adapterIndex":meter.index,"dedicatedBytes":meter.dedicated,
              "sampledPeakLocalBytes":max(row[0] for row in readings),"minLocalBudgetBytes":min(row[1] for row in readings),
              "samples":len(readings),"loadSeconds":load,"medianWarmSeconds":float(np.median(durations[1:])),
              "providerEvents":providers,"tile":"512x512 real UAV RGB",
              "model":("DINOv2 Large" if output[0].shape[1] == 1024 else "DINOv2 Base") + " frozen FP16 encoder"
              if options.dino else "COCO-initialized YOLO11m, inference only"}
    assert providers.get("DmlExecutionProvider",0)>0
    Path(options.output).write_text(json.dumps(evidence,indent=2),encoding="utf-8")
    print(json.dumps(evidence),flush=True)
finally:
    stop.set()
    sampler.join()
    meter.close()
