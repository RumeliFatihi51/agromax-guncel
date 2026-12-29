"""Independent, later-year plant-count benchmark on licensed MatchPlant imagery."""
from argparse import ArgumentParser
from collections import defaultdict
from io import BytesIO
import json
from pathlib import Path, PurePosixPath
import random
from urllib.parse import quote
from zipfile import ZipFile

import numpy as np
from PIL import Image

from common import sha256
from detection import detection_metrics, predict_boxes
from kaggle_datasets import zenodo_record, fetch, matching_member, member
from model import inference


def main():
    parser=ArgumentParser()
    parser.add_argument('cache',type=Path)
    parser.add_argument('model',type=Path)
    parser.add_argument('output',type=Path)
    parser.add_argument('--threshold',type=float,required=True)
    parser.add_argument('--seed',type=int,default=20261214)
    args=parser.parse_args()
    if not 0<=args.threshold<=1: raise ValueError('Invalid frozen model threshold.')
    sources={}
    for name in ('Annotation file.zip','UAV images.zip'):
        _,meta=zenodo_record(14856123,name)
        sources[name]=fetch(f'https://zenodo.org/records/14856123/files/{quote(name)}?download=1',args.cache/name,tuple(meta['checksum'].split(':')))
    session=inference(args.model)
    rows=[]; evidence=[]
    with ZipFile(sources['Annotation file.zip']) as labels, ZipFile(sources['UAV images.zip']) as images:
        for name in sorted(labels.namelist()):
            if not name.endswith('.json'): continue
            spec=json.loads(member(labels,name))
            if len(spec['images'])!=1 or spec['categories']!=[{'id':1,'name':'maize','supercategory':'plant'}]:
                raise ValueError('Unexpected MatchPlant annotation schema.')
            info=spec['images'][0]
            path=matching_member(images,'/'+PurePosixPath(info['file_name']).name)
            rgb=Image.open(BytesIO(member(images,path,limit=128*1024**2))).convert('RGB')
            if rgb.size!=(info['width'],info['height']): raise ValueError('Image dimension mismatch.')
            if any(a['category_id']!=1 or a['image_id']!=info['id'] or a.get('iscrowd') for a in spec['annotations']):
                raise ValueError('Invalid annotation category or image.')
            # Fixed, label-independent spatial sample; two windows per image.
            windows=[(x,y) for y in range(0,rgb.height-511,512) for x in range(0,rgb.width-511,512)]
            random.Random(f'{args.seed}:{name}').shuffle(windows)
            for x,y in windows[:2]:
                truth=[]
                for a in spec['annotations']:
                    bx,by,bw,bh=a['bbox']
                    l,t,r,b=max(x,bx),max(y,by),min(x+512,bx+bw),min(y+512,by+bh)
                    if r-l>=2 and b-t>=2 and (r-l)*(b-t)>=.5*bw*bh:
                        truth.append([l-x,t-y,r-x,b-y])
                truth=np.asarray(truth,dtype=float).reshape(-1,4)
                tile=np.asarray(rgb.crop((x,y,x+512,y+512))).transpose(2,0,1)
                prediction=predict_boxes(tile,np.ones((512,512),bool),session)
                rows.append((truth,prediction))
                evidence.append({'source':info['file_name'],'window':[x,y,512,512],'count':len(truth)})
    result={'dataset':'MatchPlant','license':'CC-BY-4.0','source':'https://zenodo.org/records/14856123',
            'model_sha256':sha256(args.model),'approved':False,'threshold':args.threshold,
            'limits':['Ground-truth boxes from distinct 2021 maize imagery; original UAVMultiCrop training ends in 2017.','Farm/flight metadata absent; label-independent spatial sample is not complete-image counting.'],
            'metrics':detection_metrics(rows,args.threshold),'samples':evidence}
    args.output.write_text(json.dumps(result,indent=2,allow_nan=False),encoding='utf-8')
    print(json.dumps(result['metrics']),flush=True)


if __name__=='__main__': main()
