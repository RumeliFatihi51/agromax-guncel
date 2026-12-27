"""Profile real ONNX DirectML work and sampled local GPU memory."""
import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
import time

import numpy as np
import onnxruntime as ort


def probe_directml(model, pixels, repeats=12):
    from dxgi_meter import Meter
    meter = Meter()
    readings = [meter.sample()]
    stop = threading.Event()

    def sample():
        while not stop.wait(.015):
            try:
                readings.append(meter.sample())
            except RuntimeError:
                break

    sampler = threading.Thread(target=sample)
    sampler.start()
    try:
        with TemporaryDirectory(prefix="agromax-ort-") as scratch:
            config = ort.SessionOptions()
            config.enable_mem_pattern = False
            config.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
            config.enable_profiling = True
            config.profile_file_prefix = str(Path(scratch) / "profile")
            start = time.perf_counter()
            session = ort.InferenceSession(str(model), sess_options=config,
                         providers=[("DmlExecutionProvider", {"device_id":meter.index}), "CPUExecutionProvider"])
            load = time.perf_counter() - start
            durations = []
            inputs = {session.get_inputs()[0].name:pixels}
            for _ in range(repeats):
                start = time.perf_counter()
                output = session.run(None, inputs)
                durations.append(time.perf_counter()-start)
                if not all(np.isfinite(value).all() for value in output):
                    raise RuntimeError("DirectML produced non-finite output.")
                readings.append(meter.sample())
            trace = Path(session.end_profiling())
            del session
            providers = {}
            for event in json.loads(trace.read_text(encoding="utf-8")):
                provider = event.get("args", {}).get("provider")
                if provider:
                    providers[provider] = providers.get(provider,0)+1
            if not providers.get("DmlExecutionProvider",0):
                raise RuntimeError("No DirectML node execution was observed.")
        return {"adapter":meter.name, "adapterIndex":meter.index, "dedicatedBytes":meter.dedicated,
                "sampledPeakLocalBytes":max(row[0] for row in readings),
                "minLocalBudgetBytes":min(row[1] for row in readings), "samples":len(readings),
                "loadSeconds":load, "medianWarmSeconds":float(np.median(durations[1:])),
                "providerEvents":providers}
    finally:
        stop.set()
        sampler.join()
        meter.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("model", type=Path)
    parser.add_argument("tile", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--dino", action="store_true")
    options = parser.parse_args()
    raw = (np.load(options.tile, allow_pickle=False)[0]*255).round().astype(np.uint8)
    if options.dino:
        from dino import normalized_rgb
        pixels = normalized_rgb(raw).numpy().astype(np.float16)
        architecture = "DINOv2 frozen FP16 encoder"
    else:
        from detection import detector_input
        pixels = detector_input(raw)
        architecture = "RF-DETR Small"
    evidence = {**probe_directml(options.model,pixels), "tile":"512x512", "model":architecture}
    options.output.write_text(json.dumps(evidence,indent=2),encoding="utf-8")
    print(json.dumps(evidence),flush=True)


if __name__ == "__main__":
    main()
