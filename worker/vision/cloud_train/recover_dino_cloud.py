"""Re-export an existing, unpublished last-block checkpoint without GPU training."""
import argparse
import gc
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
from dino import Encoder, SpatialHead, pixel_input, window_tiles
from dino_tasks import Export, infer_scores, threshold_gate
from model import combine, counts, inference
from provenance import provenance


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('task')
    parser.add_argument('dataset', type=Path)
    parser.add_argument('checkpoint', type=Path)
    parser.add_argument('diagnostic', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--architecture', default='dinov2-large')
    parser.add_argument('--attention', choices=('explicit','fused'), default='explicit')
    parser.add_argument('--seed', type=int, default=20261214)
    parser.add_argument('--epochs', type=int, required=True)
    parser.add_argument('--batch-size', type=int, default=2)
    parser.add_argument('--lr', type=float, default=.002)
    args = parser.parse_args()
    started = time.monotonic()
    validate_commercial_source(json.loads(args.dataset.read_text('utf-8')), args.task)
    parts = load_dataset(args.dataset, args.task)
    args.output.mkdir(parents=True)
    torch.set_num_threads(4)
    with np.load(args.diagnostic, allow_pickle=False) as probes:
        probe = torch.from_numpy(probes['rgb'])
        reference = probes['expected']
    with Encoder(args.architecture, torch.device('cpu')) as encoder:
        # Initial CUDA training stored the frozen backbone as FP16 before
        # converting it to FP32 for the last-block optimizer.
        encoder.encoder.half().float()
        weights = load_file(str(args.checkpoint))
        head = SpatialHead(encoder.channels)
        head.load_state_dict({k:v for k,v in weights.items() if not k.startswith('backbone:')})
        adapted = {k[9:]:v for k,v in weights.items() if k.startswith('backbone:')}
        expected_keys = {k for k,_ in encoder.encoder.named_parameters() if k.startswith('blocks.23.' if args.architecture == 'dinov2-large' else 'blocks.11.') or k.startswith('norm.')}
        if set(adapted)!=expected_keys:
            raise ValueError('Checkpoint adapted parameter inventory differs.')
        with torch.no_grad():
            for key, value in encoder.encoder.named_parameters():
                if key in adapted: value.copy_(adapted[key])
        del weights, adapted
        wrapped = Export(head.eval(), encoder).eval()
        with torch.inference_mode():
            expected = wrapped(probe).numpy()
        original_delta = float(np.abs(reference-expected).max())
        print('Recovered original probe delta:', original_delta, flush=True)
        if not np.isfinite(original_delta) or original_delta > .0001:
            raise ValueError('Recovered checkpoint differs from original training reference.')
        encoder.freeze_export_grid()
        if args.attention == 'explicit':
            encoder.explicit_export_attention()
        path = args.output/'model.onnx'
        torch.onnx.export(wrapped,(probe,),str(path),input_names=['rgb'],output_names=['score'],
                          opset_version=17,dynamo=False,external_data=False,do_constant_folding=True)
        encoder_digest = encoder.digest
        del wrapped, head
    gc.collect()
    session=inference(path)
    actual=session.run(['score'],{'rgb':probe.numpy()})[0]
    delta=max(float(np.abs(actual-reference).max()),float(np.abs(actual-expected).max()))
    print('Recovered FP32 parity:',delta,flush=True)
    if not np.isfinite(delta) or delta > .0001:
        raise ValueError('Recovered ONNX failed original FP32 parity threshold.')
    val=[(infer_scores(rgb,None,session),y) for _,rgb,y in parts['validation']]
    threshold=threshold_gate(tuple(np.arange(.15,.86,.05)),val)
    fields={}
    for field,rgb,truth in parts['test']:
        scores=infer_scores(rgb,None,session)
        r,g,b=rgb.astype(np.int16)
        candidates,baselines=fields.setdefault(field,([],[]))
        candidates.append(counts(scores,truth,threshold))
        baselines.append(counts((2*g-r-b>48).astype(np.float32),truth,.5))
    details=[{'fieldId':f,'candidate':combine(a),'baseline':combine(b)} for f,(a,b) in fields.items()]
    shutil.copyfile(args.checkpoint,args.output/'model.safetensors')
    np.savez_compressed(args.output/'holdout-inputs.npz',rgb=np.concatenate([pixel_input(next(window_tiles(rgb))[-1]).numpy() for _,rgb,_ in parts['test'][:3]]))
    report(args,{'architecture':args.architecture,'encoderSha256':encoder_digest,'encoderIntegrated':True,
                 'modelMetadata':provenance(args.architecture,path),'trainingMode':'recovered-last-block',
                 'bestEpoch':None,'loss':None,'threshold':float(threshold),'onnxMaxDifference':delta,
                 'originalProbeDifference':original_delta,'validation':combine([counts(x,y,threshold) for x,y in val]),
                 'candidate':combine([r['candidate'] for r in details]),'baseline':combine([r['baseline'] for r in details]),
                 'baselineKind':'excess-green','testFields':details,'recoveryDurationMs':round((time.monotonic()-started)*1000)})


if __name__=='__main__':
    main()
