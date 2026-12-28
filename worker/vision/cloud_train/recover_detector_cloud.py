"""Restore an existing single-class RF-DETR checkpoint and re-evaluate FP32."""
import argparse
import json
from pathlib import Path
import shutil
import time

import numpy as np
import torch
from safetensors.torch import load_file

from common import report
from dataset_layout import load_dataset
from dataset_policy import validate_commercial_source
from detection import detector_input, evaluate_detector, tiles
from provenance import provenance
from rfdetr_small import allow_windows_package_paths, export


def main():
    cli=argparse.ArgumentParser()
    cli.add_argument('task',choices=('wheat_head','emergence'))
    cli.add_argument('dataset',type=Path)
    cli.add_argument('checkpoint',type=Path)
    cli.add_argument('output',type=Path)
    cli.add_argument('--seed',type=int,default=20261214)
    cli.add_argument('--epochs',type=int,required=True)
    cli.add_argument('--batch-size',type=int,default=2)
    cli.add_argument('--lr',type=float,default=.0003)
    args=cli.parse_args()
    started=time.monotonic()
    validate_commercial_source(json.loads(args.dataset.read_text('utf-8')),args.task)
    parts=load_dataset(args.dataset,args.task)
    args.output.mkdir(parents=True)
    allow_windows_package_paths()
    from rfdetr import RFDETRSmall
    torch.set_num_threads(3)
    state=load_file(str(args.checkpoint))
    model=RFDETRSmall(pretrain_weights=None,device='cpu',amp=False)
    model.model.reinitialize_detection_head(len(state['class_embed.bias']))
    model.model.model.load_state_dict(state,strict=True)
    del state
    delta=export(model.model.model,args.output,args.seed)
    print('RF-DETR restored FP32 parity:',delta,flush=True)
    del model
    result=evaluate_detector([row for group in parts.values() for row in group],None,args.output,None)
    result.update(onnxMaxDifference=delta, modelMetadata=provenance('rf-detr-small',args.output/'model.onnx'),
                  recoveryDurationMs=round((time.monotonic()-started)*1000),trainingMode='recovered-checkpoint')
    shutil.copyfile(args.checkpoint,args.output/'model.safetensors')
    np.savez_compressed(args.output/'holdout-inputs.npz',pixels=np.concatenate([detector_input(next(tiles(row[1]))[-1]) for row in parts['test'][:3]]))
    report(args,result)


if __name__=='__main__':
    main()
