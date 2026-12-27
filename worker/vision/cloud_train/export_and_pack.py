"""Pack an evaluated candidate as an unpublished precision-checked ONNX distribution draft."""
import argparse
import json
from pathlib import Path

import numpy as np
import onnx
from onnxruntime.transformers.float16 import convert_float_to_float16
from onnxruntime.transformers.onnx_model import OnnxModel

from common import sha256
from model import inference
from provenance import provenance, validate_model


def half_storage(graph):
    # Keep sensitive operators in FP32. The ONNX file stores the parameters
    # in FP16 and expands them before their original consumers run.
    casts = []
    for tensor in graph.graph.initializer:
        if tensor.data_type == onnx.TensorProto.FLOAT and np.prod(tensor.dims) >= 256:
            name = tensor.name
            weights = onnx.numpy_helper.to_array(tensor).astype(np.float16)
            tensor.CopyFrom(onnx.numpy_helper.from_array(weights, name + "__agromax_fp16"))
            casts.append(onnx.helper.make_node("Cast", [tensor.name], [name], to=onnx.TensorProto.FLOAT))
    if not casts:
        raise ValueError("FP16 depolamaya uygun ağırlık tensörü bulunamadı.")
    ordered = casts + list(graph.graph.node)
    del graph.graph.node[:]
    graph.graph.node.extend(ordered)
    return graph


def parity(old, new, samples, names):
    maximum = 0.
    for index in range(len(samples[names[0]])):
        inputs = {key: values[index:index+1].astype(np.float32) for key,values in samples.items()}
        for before, after in zip(old.run(None, inputs), new.run(None, inputs), strict=True):
            delta = np.abs(before-after)
            if not np.isfinite(delta).all():
                return float("inf")
            maximum = max(maximum, float(delta.max()))
    return maximum


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("run", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("probes", type=Path, nargs="?", help="NPZ with real holdout tensors keyed by ONNX input name.")
    args = parser.parse_args()
    args.probes = args.probes or args.run / "holdout-inputs.npz"
    report = json.loads((args.run/"evaluation.json").read_text(encoding="utf-8"))
    source = args.run/"model.onnx"
    prior = report["evaluation"]["modelMetadata"]
    validate_model(prior, source)
    graph = onnx.load(str(source), load_external_data=False)
    if any(t.data_location == onnx.TensorProto.EXTERNAL for t in graph.graph.initializer):
        raise ValueError("Harici tensör dosyası içeren model paketlenemez.")
    if args.output.exists() and any(args.output.iterdir()):
        raise ValueError("Paket için boş bir çıktı klasörü gerekiyor.")
    args.output.mkdir(parents=True, exist_ok=True)
    import shutil
    # FP32 is the canonical evaluated artifact for every task.
    target = args.output / "model.fp32.onnx"
    shutil.copyfile(source,target)
    checkpoint = args.run / "model.safetensors"
    if checkpoint.is_file():
        shutil.copyfile(checkpoint,args.output / checkpoint.name)
    old = inference(target)
    with np.load(args.probes, allow_pickle=False) as probes:
        names = [value.name for value in old.get_inputs()]
        if set(probes.files) != set(names):
            raise ValueError("Kıyas tensörlerinin adları ONNX girdileriyle eşleşmiyor.")
        samples = {key: probes[key] for key in names}
    if any(len(values) == 0 or len(values) != len(samples[names[0]]) for values in samples.values()):
        raise ValueError("En az bir tutarlı holdout örneği gerekli.")
    probe = {key:values[:1].astype(np.float32) for key,values in samples.items()}
    if not all(np.isfinite(value).all() for value in old.run(None,probe)):
        raise ValueError("FP32 ONNX produced non-finite values.")
    report["export"] = {"fp32_sha256":sha256(target),"probe_count":len(samples[names[0]]),
                        "probe_sha256":sha256(args.probes),"precision_mode":"fp32","passed_parity":True}
    artifact_rows = [("fp32",target)]
    if prior["architecture"] != "rf-detr-small":
        half = args.output / "model.fp16.onnx"
        try:
            converted = convert_float_to_float16(graph, keep_io_types=True)
            OnnxModel(converted).topological_sort(is_deterministic=True)
            onnx.save_model(converted, str(half))
            onnx.checker.check_model(str(half))
            maximum = parity(old,inference(half),samples,names)
            if maximum > .015:
                stable=half_storage(onnx.load(str(source),load_external_data=False))
                onnx.save_model(stable,str(half))
                onnx.checker.check_model(str(half))
                maximum=parity(old,inference(half),samples,names)
                mode="fp16-storage-fp32-compute"
            else:
                mode="fp16-compute"
            report["export"]["fp16"]={"max_absolute_difference":maximum if np.isfinite(maximum) else None,
                                     "passed_parity":bool(maximum<=.015),"mode":mode}
            if maximum <= .015:
                artifact_rows.append(("fp16",half))
                report["export"]["fp16"]["sha256"]=sha256(half)
            else:
                half.unlink(missing_ok=True)
        except Exception as error:
            half.unlink(missing_ok=True)
            report["export"]["fp16"]={"passed_parity":False,"error":type(error).__name__}
    else:
        report["export"]["fp16"]={"status":"excluded_due_to_prior_numerical_failure"}
    report["approved"] = False
    evaluation = args.output/"evaluation.json"
    evaluation.write_text(json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8")
    draft = {"version":1, "status":"candidate", "dataset_scope":report.get("dataset_scope","field"), "models":[]}
    for precision,path in artifact_rows:
        draft["models"].append({"model":provenance(prior["architecture"],path),
            "kind":"pretraining-candidate" if report.get("dataset_scope")=="public_pretraining" else "field-model",
            "task":report["task"],"precision":precision,"file":path.name,"bytes":path.stat().st_size,
            "approved":False,"evaluation_sha256":sha256(evaluation)})
    (args.output/"models-manifest.draft.json").write_text(json.dumps(draft,indent=2),encoding="utf-8")


if __name__ == "__main__":
    main()
