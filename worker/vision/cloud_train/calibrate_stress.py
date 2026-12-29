"""Validation-only false-alarm calibration of an unpublished stress candidate."""
from argparse import ArgumentParser
import json
from pathlib import Path

import numpy as np

from common import sha256
from dataset_layout import load_dataset
from dino_tasks import infer_scores
from model import combine, counts, inference


def main():
    parser=ArgumentParser()
    parser.add_argument('dataset',type=Path)
    parser.add_argument('model',type=Path)
    parser.add_argument('output',type=Path)
    parser.add_argument('--original-threshold',type=float,required=True)
    args=parser.parse_args()
    parts=load_dataset(args.dataset,'stress')
    session=inference(args.model)
    validation=[(infer_scores(rgb,None,session),truth) for _,rgb,truth in parts['validation']]
    # Fixed before looking at holdout; never tune thresholds on the test rows.
    candidates=[]
    for threshold in np.arange(.15,.981,.05):
        metrics=combine([counts(scores,truth,threshold) for scores,truth in validation])
        candidates.append({'threshold':float(threshold),**metrics})
    accepted=[row for row in candidates if row['falsePositiveRate']<=.10 and row['recall']>=.50]
    selected=max(accepted,key=lambda row:(row['iou'],-row['falsePositiveRate'])) if accepted else None
    result={'approved':False,'dataset_sha256':sha256(args.dataset),'model_sha256':sha256(args.model),
            'policy':{'validation_max_fpr':.10,'validation_min_recall':.50},'validation_curve':candidates,
            'candidate':selected,'original_threshold':args.original_threshold,'holdout':None}
    if selected is not None:
        test=[(infer_scores(rgb,None,session),truth) for _,rgb,truth in parts['test']]
        result['holdout']={'original':combine([counts(scores,truth,args.original_threshold) for scores,truth in test]),
                           'diagnostic_candidate':combine([counts(scores,truth,selected['threshold']) for scores,truth in test])}
    args.output.write_text(json.dumps(result,indent=2,allow_nan=False),encoding='utf-8')
    print(json.dumps({'candidate':selected,'holdout':result['holdout']}),flush=True)


if __name__=='__main__': main()
