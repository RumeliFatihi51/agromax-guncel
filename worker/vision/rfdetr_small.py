"""RF-DETR Small COCO checkpoint, training and single-class ONNX export."""
import os
import sys
from pathlib import Path

import numpy as np
import torch
from safetensors.torch import load_file, save_file

from provenance import SOURCES
from imagery import sha256

ARCHITECTURE = "rf-detr-small"
TILE = 512
# Set only from the independently checked upstream release artifact.
PRETRAIN_SHA256 = "d81979a9213a2109345158ce9232668df4c1ae52e9b8db3f2ec0a8cbad959b33"


def export(network, folder, seed):
    import onnx
    import onnxruntime as ort

    class Output(torch.nn.Module):
        def __init__(self, model):
            super().__init__()
            self.network = model

        def forward(self, pixels):
            boxes, logits = self.network(pixels)[:2]
            # RF-DETR remaps custom COCO categories to zero-based labels.
            # Our single target category therefore occupies logit index zero.
            return boxes, logits[:, :, :1].sigmoid()

    network = network.to("cpu").eval()
    network.export()
    wrapped = Output(network).eval()
    probe = torch.randn((1, 3, TILE, TILE), generator=torch.Generator().manual_seed(seed))
    path = folder / "model.onnx"
    with torch.inference_mode():
        expected = wrapped(probe)
        torch.onnx.export(wrapped, (probe,), str(path), opset_version=17,
                          input_names=["pixels"], output_names=["boxes", "scores"],
                          dynamo=False, external_data=False)
    onnx.checker.check_model(str(path))
    settings = ort.SessionOptions()
    settings.intra_op_num_threads = 2
    session = ort.InferenceSession(str(path), sess_options=settings, providers=["CPUExecutionProvider"])
    actual = session.run(["boxes", "scores"], {"pixels": probe.numpy()})
    differences = [np.abs(a-b.numpy()) for a,b in zip(actual, expected, strict=True)]
    if any(not np.isfinite(values).all() for values in differences):
        raise ValueError("RF-DETR ONNX çıktı denetiminde sonlu olmayan değer bulundu.")
    delta = max(float(values.max()) for values in differences)
    if delta > .001:
        raise ValueError("RF-DETR ONNX ve PyTorch çıktıları uyuşmuyor.")
    return delta


def allow_windows_package_paths():
    if os.name != "nt":
        return
    extended = chr(92) * 2 + "?" + chr(92)
    for index, value in enumerate(sys.path):
        path = Path(value)
        if path.name != "site-packages" or not path.is_absolute() or value.startswith(extended):
            continue
        if value.startswith(chr(92) * 2):
            sys.path[index] = extended + "UNC" + chr(92) + value[2:]
        else:
            sys.path[index] = extended + value


def fit(dataset, folder, scratch, *, epochs, seed, device, previous=None, batch_size=2, lr=.0003):
    os.environ.setdefault("NO_ALBUMENTATIONS_UPDATE", "1")
    allow_windows_package_paths()
    import matplotlib
    matplotlib.use("Agg", force=True)
    try:
        from rfdetr import RFDETRSmall
    except ImportError as error:
        raise ValueError("RF-DETR eğitim paketi eksik. Eğitim ortamında requirements-detector.txt yükle.") from error
    initial = os.environ.get("AGROMAX_RFDETR_SMALL")
    source = Path(initial) if initial else None
    if previous is None and (source is None or not source.is_file() or sha256(source) != PRETRAIN_SHA256):
        raise ValueError(f"RF-DETR Small için doğrulanmış COCO ağırlığı gerekli: {SOURCES[ARCHITECTURE]}")
    torch.set_num_threads(5)
    torch.manual_seed(seed)
    model = RFDETRSmall(pretrain_weights=str(source) if previous is None else None, device=device.type, amp=device.type == "cuda")
    model.model.model.backbone[0].encoder.requires_grad_(False)
    if previous:
        model.model.reinitialize_detection_head(2)
        model.model_config.num_classes = 2
        model.model.model.load_state_dict(load_file(str(previous)), strict=True)
    model.train(dataset_dir=str(dataset), output_dir=str(scratch / "run"), epochs=epochs,
                batch_size=batch_size, grad_accum_steps=2, num_workers=0, seed=seed,
                lr=lr, lr_encoder=lr/10, device=device.type, freeze_encoder=True,
                amp=device.type == "cuda", multi_scale=False, square_resize_div_64=True,
                early_stopping=True, early_stopping_patience=4, use_ema=False,
                tensorboard=False, run_test=False)
    network = model.model.model
    checkpoint = scratch / "run" / "checkpoint_best_total.pth"
    from argparse import Namespace
    with torch.serialization.safe_globals([Namespace]):
        network.load_state_dict(torch.load(checkpoint, map_location="cpu", weights_only=True)["model"])
    state = {key: value.detach().cpu().contiguous().clone() for key, value in network.state_dict().items()}
    save_file(state, str(folder / "model.safetensors"))
    del state
    return export(network, folder, seed)
