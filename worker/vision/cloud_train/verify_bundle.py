"""Candidate-bundle verifier and non-promoting comparison report."""
import argparse
from hashlib import file_digest
from math import isfinite
import json
from pathlib import Path, PurePosixPath
import sys
from zipfile import ZipFile

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from provenance import validate_model

HISTORICAL = {
    "weed":{"metric":"iou","value":.607843137254902,"dataset":"ws_dino_weed_segmentation"},
    "wheat_head":{"metric":"map","value":None,"dataset":"No previous GWHD run"},
    "flood":{"metric":"iou","value":None,"dataset":"No previous FloodNet run"},
    "disease":{"metric":"iou","value":.164,"dataset":"NWRD ground-level archived run"},
}
def comparison(report):
    task=report["task"]
    before=HISTORICAL.get(task,{"metric":None,"value":None,"dataset":None})
    metric=before["metric"] or ("map" if task in ("emergence","row_gap","wheat_head") else "iou")
    metrics=report["evaluation"]["candidate"]
    return {"task":task,"metric":metric,"previous":before["value"],"previous_dataset":before["dataset"],
            "candidate":metrics.get(metric),"candidate_dataset":report.get("dataset_id"),
            "comparable":False,"approved":False,"publication":"Independent target-field acceptance unavailable"}

def inventory(root):
    outputs=[]
    for record in sorted(root.rglob("evaluation.json")):
        draft=record.parent/"models-manifest.draft.json"
        if draft.exists():
            outputs.append(comparison(json.loads(record.read_text("utf-8"))))
    return outputs

def verify_bundle(path):
    with ZipFile(path) as z:
        names=z.namelist()
        if len(names)!=len(set(names)) or any(PurePosixPath(n).is_absolute() or ".." in PurePosixPath(n).parts for n in names):
            raise ValueError("Unsafe or duplicate bundle member.")
        checks=json.loads(z.read("checksums.json"))
        if set(checks)!=set(names)-{"checksums.json"}:
            raise ValueError("Bundle checksum inventory differs.")
        for name,digest in checks.items():
            with z.open(name) as stream:
                actual=file_digest(stream,"sha256").hexdigest()
            if digest!=actual: raise ValueError(f"Checksum mismatch: {name}")
        verified=[]
        for name in names:
            if not name.endswith("/models-manifest.draft.json"): continue
            draft=json.loads(z.read(name)); prefix=str(PurePosixPath(name).parent)
            evaluation=prefix+"/evaluation.json"
            report=json.loads(z.read(evaluation))
            if draft.get("status")!="candidate" or report.get("approved") is not False or report.get("publication",{}).get("eligible") is not False:
                raise ValueError("Candidate package may never authorize activation.")
            scope=report.get("dataset_scope")
            if scope not in ("field","public_pretraining") or draft.get("dataset_scope")!=scope:
                raise ValueError("Candidate scope mismatch.")
            dataset=prefix+"/dataset-provenance.json"
            if checks.get(dataset)!=report.get("dataset_manifest_sha256"):
                raise ValueError("Dataset provenance digest mismatch.")
            from dataset_policy import validate_commercial_source
            spec=json.loads(z.read(dataset))
            if spec.get("task")!=report["task"] or spec.get("scope","field")!=scope:
                raise ValueError("Dataset task or scope mismatch.")
            validate_commercial_source(spec,report["task"])
            model_arch=report["evaluation"]["architecture"]
            detection=report["task"] in ("emergence","row_gap","wheat_head")
            if detection != (model_arch=="rf-detr-small"):
                raise ValueError("Architecture does not match task.")
            metrics=report["evaluation"]["candidate"]
            required=("map","map50","mae","precision","recall") if detection else ("iou","precision","recall")
            for metric in required:
                value=metrics.get(metric)
                if type(value) not in (float,int) or not isfinite(value) or value<0 or (metric!="mae" and value>1):
                    raise ValueError(f"Invalid or missing evaluation metric: {metric}")
            rows=draft["models"]
            if not rows or len({row["file"] for row in rows})!=len(rows) or sum(row["precision"]=="fp32" for row in rows)!=1:
                raise ValueError("Invalid candidate artifact inventory.")
            for row in rows:
                validate_model(row["model"])
                if row.get("approved") is not False or row["task"]!=report["task"] or row["model"]["architecture"]!=model_arch:
                    raise ValueError("Candidate task or approval mismatch.")
                if report.get("dataset_scope")=="public_pretraining" and row.get("kind")!="pretraining-candidate":
                    raise ValueError("Public dataset cannot be a field-model release.")
                file=row["file"]
                if PurePosixPath(file).name!=file:
                    raise ValueError("Invalid candidate file name.")
                member=prefix+"/"+file
                if checks[member]!=row["model"]["sha256"] or z.getinfo(member).file_size!=row["bytes"] or checks[evaluation]!=row["evaluation_sha256"]:
                    raise ValueError("Candidate file/evaluation digest mismatch.")
                if row["precision"] not in ("fp32","fp16"):
                    raise ValueError("Unknown precision.")
                if row["precision"]=="fp16" and report.get("export",{}).get("fp16",{}).get("passed_parity") is not True:
                    raise ValueError("FP16 artifact has no passed parity result.")
                if row["model"]["architecture"]=="rf-detr-small" and row["precision"]!="fp32":
                    raise ValueError("RF-DETR precision rejected.")
            verified.append(comparison(report))
        if not verified: raise ValueError("No evaluated candidates in bundle.")
        return verified

def main():
    cli=argparse.ArgumentParser()
    cli.add_argument("bundle",type=Path)
    args=cli.parse_args()
    print(json.dumps(verify_bundle(args.bundle),indent=2,ensure_ascii=False))
if __name__=="__main__": main()
