"""Common cloud command-line setup and evidence writing."""
from argparse import ArgumentParser
import json
import os
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from imagery import sha256
from model_distribution import TASKS


def parser(detect):
    args = ArgumentParser()
    args.add_argument("task", choices=(*TASKS[-2:],"wheat_head") if detect else TASKS[:-2])
    args.add_argument("dataset", type=Path)
    args.add_argument("output", type=Path)
    args.add_argument("--epochs", type=int, default=20)
    args.add_argument("--seed", type=int, default=20261214)
    args.add_argument("--batch-size", type=int, default=2 if detect else 1)
    args.add_argument("--lr", type=float, default=.0003 if detect else .002)
    args.add_argument("--cpu", action="store_true", help="Allow an explicit CPU smoke or reference run.")
    return args


def prepare(args):
    import torch
    spec = json.loads(args.dataset.read_text(encoding="utf-8"))
    from dataset_policy import validate_commercial_source
    validate_commercial_source(spec,args.task)
    if not 1 <= args.batch_size <= 32 or not 0 < args.lr <= .1:
        raise ValueError("Invalid batch size or learning rate.")
    if not 1 <= args.epochs <= 100:
        raise ValueError("Bulut koşumu 1–100 eğitim turu destekliyor.")
    if not args.cpu:
        if not torch.cuda.is_available():
            raise RuntimeError("NVIDIA CUDA aygıtı bulunamadı. Yalnızca referans koşumu için --cpu kullan.")
        os.environ["AGROMAX_VISION_CLOUD_CUDA"] = "1"
    else:
        os.environ["AGROMAX_VISION_CPU_ONLY"] = "1"
    os.environ.setdefault("CUBLAS_WORKSPACE_CONFIG", ":4096:8")
    torch.backends.cudnn.benchmark = False
    torch.use_deterministic_algorithms(True, warn_only=True)
    args.output.mkdir(parents=True, exist_ok=True)
    if any(args.output.iterdir()):
        raise ValueError("Yeni koşum için boş bir çıktı klasörü gerekli.")


def report(args, metrics):
    spec = json.loads(args.dataset.read_text(encoding="utf-8"))
    public = spec.get("scope") == "public_pretraining"
    result = {"task": args.task, "seed":args.seed, "epochs":args.epochs,
              "batch_size":args.batch_size, "lr":args.lr,
              "dataset_scope":spec.get("scope","field"), "dataset_id":spec.get("dataset_id"),
              "dataset_license":spec.get("license"), "source":spec.get("source"),
              "validation_limitations":spec.get("limitations",[]),
              "publication": {"eligible":False, "reasons":["Public pretraining; independent target field evaluation required." if public else "Manual field review and registry validation required."]},
              "dataset_manifest_sha256":sha256(args.dataset), "approved":False, "evaluation":metrics}
    (args.output/"evaluation.json").write_text(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8")
    print(json.dumps({"task":args.task, "architecture": metrics["architecture"], "test": metrics["candidate"]}))
