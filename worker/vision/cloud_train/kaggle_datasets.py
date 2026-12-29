"""Official, license-gated datasets for the Kaggle public-pretraining workflow.

All adapters preserve source holdout membership. Unknown field, flight,
and date metadata remain unknown; public pretraining never qualifies as
an independently validated AgroMax field model.
"""
from collections import defaultdict
from contextlib import contextmanager
import csv
import hashlib
from io import BytesIO, RawIOBase, StringIO
import json
from pathlib import Path, PurePosixPath
import random
import re
import shutil
from zipfile import ZipFile

import numpy as np
from PIL import Image
import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

from dataset_layout import PUBLIC_PRETRAINING, SPLITS, decode_boxes, load_dataset

GFZ_ROOT = "https://doidata.gfz.de/weedsgalore_e_celikkan_2024/"
WEED_SHA256 = "5d8395c274d990cd8fbfa728445f65c398be2b5d777bd5145eb9ae5ca4d9b68c"
GWHD_RECORD = 5092309
NWRD_RECORD = 21672928
MAIZE_RECORD = 20332029
MATCHPLANT_RECORD = 14856123
FLOOD_REPO = "https://github.com/BinaLab/FloodNet-Supervised_v1.0"
FLOOD_README = "https://raw.githubusercontent.com/BinaLab/FloodNet-Supervised_v1.0/main/README.md"
FLOOD_URL = "https://www.dropbox.com/scl/fo/k33qdif15ns2qv2jdxvhx/ANGaa8iPRhvlrvcKXjnmNRc?rlkey=ao2493wzl1cltonowjdbrnp7f&e=2&dl=1"
SOURCES = {
    "WeedsGalore": GFZ_ROOT, "GWHD2021": f"https://zenodo.org/records/{GWHD_RECORD}",
    "FloodNet": FLOOD_REPO, "NWRD": f"https://zenodo.org/records/{NWRD_RECORD}",
    "MaizeWaterStress2025": f"https://zenodo.org/records/{MAIZE_RECORD}",
    "MaizeCommonRust2025": f"https://zenodo.org/records/{MAIZE_RECORD}",
    "MatchPlant": f"https://zenodo.org/records/{MATCHPLANT_RECORD}",
    "UAVMultiCrop": "https://zenodo.org/records/4890370",
    "NWRD-PSNC": "https://zenodo.org/records/21672928; https://zenodo.org/records/14707857",
}
CITATIONS = {
    "WeedsGalore": "Celikkan et al., WeedsGalore, WACV 2025, arXiv:2502.13103",
    "GWHD2021": "David et al., Global Wheat Head Dataset 2021, doi:10.5281/zenodo.5092309",
    "FloodNet": "Rahnemoonfar et al., FloodNet, IEEE Access 2021, doi:10.1109/ACCESS.2021.3090981",
    "NWRD": "NWRD, Zenodo record 21672928; see record for authors and attribution.",
    "MaizeWaterStress2025": "Suiçmez, Yilmaz & Kahraman (2026), doi:10.5281/zenodo.20332029, transformed RGB previews and binary masks.",
    "MaizeCommonRust2025": "Suiçmez, Yilmaz & Kahraman (2026), doi:10.5281/zenodo.20332029, transformed RGB previews and binary masks.",
    "MatchPlant": "Washburn et al., MatchPlant, doi:10.5281/zenodo.14856123, tiled RGB and COCO maize boxes.",
    "UAVMultiCrop": "David et al. (2021), Plant detection and counting, doi:10.5281/zenodo.4890370, cropped RGB and COCO boxes.",
    "NWRD-PSNC": "NWRD (doi:10.5281/zenodo.21672928) and PSNC Plant leaves image segmentation dataset (doi:10.5281/zenodo.14707857), derived binary lesion patches.",
}


def sha(path, algorithm="sha256"):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, algorithm).hexdigest()


def source_metadata(url):
    with requests.Session() as session:
        retry = Retry(total=3, connect=3, read=3, status=3,
                      backoff_factor=2, status_forcelist=(429,500,502,503,504),
                      allowed_methods={"GET"}, respect_retry_after_header=True)
        session.mount("https://", HTTPAdapter(max_retries=retry))
        response = session.get(url, timeout=(15,60))
        response.raise_for_status()
        return response


def get_text(url):
    return source_metadata(url).text


def zenodo_record(record, expected_name):
    response = source_metadata(f"https://zenodo.org/api/records/{record}")
    data = response.json()
    license_id = data["metadata"].get("license", {}).get("id", "").lower()
    print(f"Zenodo {record}: license={license_id}", flush=True)
    if license_id != "cc-by-4.0":
        raise ValueError("Zenodo record license is missing or outside the permitted set.")
    matches = [item for item in data["files"] if item["key"] == expected_name]
    if len(matches) != 1:
        raise ValueError("Published archive is missing or ambiguous.")
    return data, matches[0]


def fetch(url, target, checksum=None, limit=16*1024**3):
    target = Path(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    algo, digest = checksum if checksum else (None,None)
    if target.is_file() and algo and sha(target, algo) == digest:
        return target
    temporary = target.with_suffix(target.suffix+".part")
    try:
        with requests.get(url,stream=True,timeout=(20,90)) as response:
            response.raise_for_status()
            if response.headers.get("Content-Type","").startswith("text/html"):
                raise ValueError("Source returned HTML instead of the requested archive.")
            size = int(response.headers.get("Content-Length","0"))
            if size > limit or (size and shutil.disk_usage(target.parent).free < size + 512*1024**2):
                raise ValueError("Insufficient local disk budget for this archive.")
            written = 0
            with temporary.open("wb") as out:
                for chunk in response.iter_content(1024*1024):
                    written += len(chunk)
                    if written > limit:
                        raise ValueError("Archive exceeds configured size limit.")
                    out.write(chunk)
        if not written or (size and written != size) or (algo and sha(temporary,algo) != digest):
            raise ValueError("Archive size/checksum mismatch.")
        temporary.replace(target)
        return target
    finally:
        temporary.unlink(missing_ok=True)


class RangeArchive(RawIOBase):
    """Read only selected members of the 10 GB official GWHD ZIP.

    ZIP member CRC32 is checked by ZipFile. Entire-file MD5 is recorded
    as published but cannot be verified for a partial download.
    """
    def __init__(self,url,size):
        self.url,self.size,self.position=url,size,0
        self.http=requests.Session()

    def seekable(self): return True
    def tell(self): return self.position
    def seek(self,offset,whence=0):
        self.position=(0,self.position,self.size)[whence]+offset
        if self.position < 0:
            raise OSError("Negative ZIP offset.")
        return self.position

    def read(self,size=-1):
        size=min(self.size-self.position, size if size >= 0 else self.size)
        if size <= 0:
            return b""
        if size > 128*1024**2:
            raise ValueError("Remote ZIP member exceeds read limit.")
        start,end=self.position,self.position+size-1
        with self.http.get(self.url,headers={"Range":f"bytes={start}-{end}","Accept-Encoding":"identity"},
                           stream=True,timeout=(15,90)) as response:
            if response.status_code != 206 or response.headers.get("Content-Range") != f"bytes {start}-{end}/{self.size}":
                raise OSError("Source does not support verified ZIP ranges; supply official archive locally.")
            data=response.content
        if len(data)!=size:
            raise OSError("Incomplete ZIP range.")
        self.position+=size
        return data

    def close(self):
        self.http.close()
        super().close()


def member(zip_file,name,limit=32*1024**2):
    info=zip_file.getinfo(name)
    if info.file_size > limit:
        raise ValueError("Unexpected oversized source member.")
    return zip_file.read(info)


def matching_member(z, suffix):
    found=[name for name in z.namelist() if name.lower().endswith(suffix.lower()) and not name.endswith("/")]
    if len(found)!=1:
        raise ValueError(f"Expected unique archive member {suffix}, got {len(found)}.")
    return found[0]


def choose(rows,limit,seed):
    """Deterministic source-group-balanced sample, never using label quality to rank."""
    groups=defaultdict(list)
    for row in rows:
        groups[row["split_group"]].append(row)
    rng=random.Random(seed)
    for group in groups.values():
        rng.shuffle(group)
    keys=sorted(groups)
    picked=[]
    while keys and len(picked)<limit:
        for key in keys[:]:
            if len(picked)>=limit: break
            picked.append(groups[key].pop())
            if not groups[key]: keys.remove(key)
    return picked


def manifest(folder,dataset,rows,limitations,evidence):
    task,license_id=PUBLIC_PRETRAINING[dataset]
    result={"task":task,"format":"folders","dataset_id":dataset,"scope":"public_pretraining",
            "license":license_id,"source":SOURCES[dataset],"citation":CITATIONS[dataset],
            "limitations":limitations,"source_evidence":evidence,"samples":rows}
    path=folder/"dataset.json"
    path.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding="utf-8")
    parts=load_dataset(path,task)
    print(dataset,{key:len(value) for key,value in parts.items()},flush=True)
    return path


def row_meta(split,group,field,flight,captured):
    return {"split":split,"source_split":split,"split_group":group,"field_group":field,
            "flight_group":flight,"captured_on":captured}


def write_pair(folder,index,rgb,mask,row):
    folder.mkdir(parents=True,exist_ok=True)
    if rgb.size!=mask.size:
        raise ValueError("Image and label dimensions differ.")
    row=dict(row)
    row["image"]=f"rgb-{index}.png"
    row["mask"]=f"mask-{index}.png"
    rgb.convert("RGB").save(folder/row["image"])
    mask.save(folder/row["mask"])
    return row


def prepare_weeds(cache,folder,limits,seed):
    readme=get_text(GFZ_ROOT+"README.md")
    if "CC BY 4.0" not in readme:
        raise ValueError("WeedsGalore CC BY 4.0 source statement changed.")
    archive=fetch(GFZ_ROOT+"weedsgalore-dataset.zip",cache/"weedsgalore.zip",("sha256",WEED_SHA256))
    rows=[]
    with ZipFile(archive) as z:
        for split,source in zip(SPLITS,("train","val","test")):
            names=member(z,matching_member(z,f"/splits/{source}.txt")).decode().splitlines()
            selected=choose([dict(row_meta(split,"official-spatial-"+split,"GFZ maize study field",
                                            stem[:10],stem[:10]),stem=stem)
                             for stem in names if re.fullmatch(r"\d{4}-\d{2}-\d{2}_\d+",stem)],limits[split],seed)
            for item in selected:
                stem=item.pop("stem")
                arrays=[np.asarray(Image.open(BytesIO(member(z,matching_member(z,f"/images/{stem}_{band}.png"))))) for band in "RGB"]
                raw=np.stack(arrays,axis=-1)
                low,high=8000,50000
                rgb=Image.fromarray(np.rint(np.clip((raw.astype(np.float32)-low)/(high-low),0,1)*255).astype(np.uint8))
                label=np.asarray(Image.open(BytesIO(member(z,matching_member(z,f"/semantics/{stem}.png")))))
                if label.ndim!=2 or not set(np.unique(label)).issubset({0,1,2,3,4,5,255}):
                    raise ValueError("Unexpected WeedsGalore semantic codes.")
                mask=Image.fromarray(np.where(label==255,255,label>=2).astype(np.uint8))
                rows.append(write_pair(folder,len(rows),rgb,mask,item))
    return manifest(folder,"WeedsGalore",rows,["Official spatial partitions in one study field; acquisition dates overlap. Independent farm and later-season validation required."],
                    {"archive_sha256":sha(archive),"partition":"GFZ official spatial list","rgb_stretch":[8000,50000]})


def gwhd_boxes(text):
    if text.strip().lower() in ("no_box",""): return []
    output=[]
    for value in text.split(";"):
        a,b,c,d=map(float,value.split())
        if c<=a or d<=b:
            raise ValueError("Invalid GWHD XYXY box.")
        output.append([a,b,c-a,d-b])
    return output


@contextmanager
def official_gwhd(cache,meta,archive_path=None):
    if archive_path:
        path=Path(archive_path)
        algo,digest=meta["checksum"].split(":")
        if sha(path,algo)!=digest: raise ValueError("GWHD archive checksum mismatch.")
        with ZipFile(path) as z: yield z,"full-archive-checksum"
    else:
        url=f"https://zenodo.org/records/{GWHD_RECORD}/files/{meta['key']}?download=1"
        with RangeArchive(url,meta["size"]) as remote, ZipFile(remote) as z:
            yield z,"range-and-member-crc32"


def prepared_gwhd(folder, expected_index_sha256):
    """Consume an already source-verified GWHD subset using a pinned checksum inventory."""
    folder=Path(folder).resolve()
    index=folder/"checksums.json"
    if not expected_index_sha256 or sha(index)!=expected_index_sha256:
        raise ValueError("Mounted GWHD checksum inventory mismatch.")
    checks=json.loads(index.read_text("utf-8"))
    dataset=folder/"dataset.json"
    spec=json.loads(dataset.read_text("utf-8"))
    if (spec.get("dataset_id"),spec.get("task"),spec.get("license"),spec.get("scope")) != (
        "GWHD2021","wheat_head","CC-BY-4.0","public_pretraining"):
        raise ValueError("Mounted dataset provenance is not permitted.")
    names={"dataset.json",*(row["image"] for row in spec["samples"])}
    if set(checks)!=names:
        raise ValueError("Mounted GWHD asset inventory differs.")
    for name,digest in checks.items():
        path=(folder/name).resolve()
        if not path.is_relative_to(folder) or sha(path)!=digest:
            raise ValueError("Mounted GWHD asset checksum mismatch.")
    parts=load_dataset(dataset,"wheat_head")
    print("Verified mounted GWHD",{split:len(entries) for split,entries in parts.items()},flush=True)
    return dataset


def prepare_gwhd(cache,folder,limits,seed,archive_path=None):
    _,meta=zenodo_record(GWHD_RECORD,"gwhd_2021.zip")
    rows=[];folder.mkdir(parents=True,exist_ok=True)
    with official_gwhd(cache,meta,archive_path) as (z,verification):
        metadata=csv.DictReader(StringIO(member(z,matching_member(z,"/metadata_dataset.csv")).decode("utf-8-sig")),delimiter=";")
        sites={row["name"]:row for row in metadata}
        all_rows={}
        for split,source in zip(SPLITS,("train","val","test")):
            reader=csv.DictReader(StringIO(member(z,matching_member(z,f"/competition_{source}.csv")).decode("utf-8-sig")))
            group=[]
            for entry in reader:
                domain=entry["domain"]
                site=sites.get(domain,{})
                location=site.get("location")
                # Domain is an actual measurement session. Site is available for most entries.
                item=row_meta(split,domain,location,domain,None)
                group.append(dict(item,filename=entry["image_name"],boxes=gwhd_boxes(entry["BoxesString"])))
            all_rows[split]=group
        # Maintain entire published domain groups; drop any site repeated across partitions.
        taken=set()
        for split in reversed(SPLITS):
            candidates=[r for r in all_rows[split] if not r["field_group"] or r["field_group"] not in taken]
            all_rows[split]=candidates
            taken.update(r["field_group"] for r in candidates if r["field_group"])
        for split in SPLITS:
            for item in choose(all_rows[split],limits[split],seed):
                filename=item.pop("filename")
                raw=member(z,matching_member(z,"/images/"+PurePosixPath(filename).name))
                image=Image.open(BytesIO(raw)).convert("RGB")
                decode_boxes(item["boxes"],np.asarray(image).transpose(2,0,1))
                item["image"]=f"rgb-{len(rows)}.png"
                image.save(folder/item["image"])
                rows.append(item)
    return manifest(folder,"GWHD2021",rows,["Wheat head detection only; not seedling emergence.","Official domains retained, overlapping known sites removed, per-image acquisition dates absent in archive."],
                    {"published_checksum":meta["checksum"],"archive_verification":verification,"box_format":"XYWH from source XYXY"})


def split_from_path(name):
    components=[p.lower() for p in PurePosixPath(name).parts]
    for split,aliases in (("validation",("val","valid","validation")),("train",("train",)),("test",("test",))):
        if any(any(p==alias or p.startswith(alias+"_") or p.startswith(alias+"-") for alias in aliases) for p in components[:-1]):
            return split
    return None


def paired_members(z):
    """FloodNet official folder structures have separate image and label directories."""
    images,labels={},{}
    for name in z.namelist():
        path=PurePosixPath(name)
        split=split_from_path(name)
        if not split or path.suffix.lower() not in (".jpg",".jpeg",".png",".tif",".tiff"):
            continue
        parent="/".join(path.parts[:-1]).lower()
        is_label=any(x in parent for x in ("label","mask","groundtruth","ground_truth"))
        key=(split,re.sub(r"(_lab|_label|_mask)$","",path.stem.lower()))
        target=labels if is_label else images
        if key in target: raise ValueError("Ambiguous source image/label pair.")
        target[key]=name
    return [(key,images[key],labels[key]) for key in sorted(images.keys() & labels.keys())]


def prepare_flood(cache,folder,limits,seed,archive_path=None):
    readme=get_text(FLOOD_README)
    if "cdla.io/permissive-1-0/" not in readme:
        raise ValueError("FloodNet's official data license is not confirmed.")
    archive=Path(archive_path) if archive_path else fetch(FLOOD_URL,cache/"floodnet.zip",limit=16*1024**3)
    rows=[]
    with ZipFile(archive) as z:
        pairs=paired_members(z)
        for split in SPLITS:
            candidates=[dict(row_meta(split,"FloodNet-official-"+split,"Hurricane Harvey study area",None,None),image_member=i,mask_member=m)
                        for (partition,_),i,m in pairs if partition==split]
            if not candidates:
                raise ValueError(f"FloodNet official supervised {split} image/mask pairs missing. Supply the original labelled archive.")
            for item in choose(candidates,limits[split],seed):
                image=Image.open(BytesIO(member(z,item.pop("image_member")))).convert("RGB")
                raw=Image.open(BytesIO(member(z,item.pop("mask_member"))))
                labels=np.asarray(raw)
                if labels.ndim!=2 or not set(np.unique(labels)).issubset(set(range(10))|{255}):
                    raise ValueError("Unexpected FloodNet labels.")
                # Classes 1/3 flooded built environment, 5 surface water.
                mask=Image.fromarray(np.where(labels==255,255,np.isin(labels,[1,3,5])).astype(np.uint8))
                if mask.size!=image.size: raise ValueError("FloodNet label dimensions differ.")
                rows.append(write_pair(folder,len(rows),image.resize((512,512),Image.Resampling.BILINEAR),
                                       mask.resize((512,512),Image.Resampling.NEAREST),item))
    return manifest(folder,"FloodNet",rows,["Flooded infrastructure and surface-water proxy; not validated agricultural inundation.",
                  "One disaster event; per-image acquisition date and flight identity unavailable. Official split only."],
                    {"archive_sha256":sha(archive),"positive_classes":[1,3,5],"license_reference":FLOOD_README})


def prepare_rust(cache,folder,limits,seed,allow=False):
    data,meta=zenodo_record(NWRD_RECORD,"NWRD.zip")
    if not allow:
        print("NWRD download disabled; set ALLOW_NWRD=True after reviewing the source record.",flush=True)
        return None
    algo,digest=meta["checksum"].split(":")
    archive=fetch(f"https://zenodo.org/records/{NWRD_RECORD}/files/NWRD.zip?download=1", cache/"nwrd.zip",(algo,digest))
    from wheat_rust_benchmark import pairs,read
    rows=[]
    with ZipFile(archive) as z:
        folders=pairs(z)
        keys=sorted(folders["train"])
        random.Random(seed).shuffle(keys)
        cut=max(1, len(keys)//5)
        source_splits={"train":keys[cut:],"validation":keys[:cut],"test":sorted(folders["test"])}
        seen=set()
        # Keep the held-out test images first and remove exact duplicates
        # before selecting the training/validation subset.
        for split in reversed(SPLITS):
            kept=0
            for key in source_splits[split]:
                if kept>=limits[split]: break
                source="test" if split=="test" else "train"
                decoded=read(z,folders[source][key])
                if decoded is None: continue
                rgb,mask,_=decoded
                fingerprint=hashlib.sha256(rgb.tobytes()).hexdigest()
                if fingerprint in seen: continue
                seen.add(fingerprint)
                item=row_meta(split,"NWRD-image-"+key,None,None,None)
                rows.append(write_pair(folder,len(rows),Image.fromarray(rgb.transpose(1,2,0)),Image.fromarray(mask),item))
                kept+=1
    return manifest(folder,"NWRD",rows,["Ground-level rust images; source train used for train/validation, original test retained. Farm and flight metadata missing."],
                    {"archive_checksum":meta["checksum"],"title":data["metadata"].get("title")})


def prepare_maize(cache, folder, limits, seed, task='stress'):
    """Use non-overlapping spatial strips, because each task has one orthomosaic."""
    if task not in ('stress','disease'):
        raise ValueError('Invalid maize task.')
    source_task = 'water' if task == 'stress' else 'rust'
    dataset = 'MaizeWaterStress2025' if task == 'stress' else 'MaizeCommonRust2025'
    archive_name = '02_processed_patches.zip'
    _, meta = zenodo_record(MAIZE_RECORD, archive_name)
    archive = fetch(f'https://zenodo.org/records/{MAIZE_RECORD}/files/{archive_name}?download=1', cache/archive_name, tuple(meta['checksum'].split(':')))
    rows = []
    with ZipFile(archive) as z:
        records = list(csv.DictReader(StringIO(member(z,matching_member(z,'/meta/patches.csv')).decode('utf-8-sig'))))
        selected = [row for row in records if row['src_task'] == source_task]
        if not selected:
            raise ValueError('No source task patches.')
        # Fixed spatial cut points selected by source extent, before inspecting masks.
        max_x = max(int(row['x1']) for row in selected)
        first, second = int(max_x*.55), int(max_x*.78)
        groups = {split:[] for split in SPLITS}
        for entry in selected:
            x0,x1,y0,y1 = (int(entry[k]) for k in ('x0','x1','y0','y1'))
            if not (0 < x1-x0 <= int(entry['tile_w']) and 0 < y1-y0 <= int(entry['tile_h'])):
                raise ValueError('Inconsistent patch coordinates.')
            if x1-x0 != int(entry['tile_w']) or y1-y0 != int(entry['tile_h']):
                continue  # Source edge padding has no observed pixel support.
            split = ('train' if x1 <= first-112 else 'validation' if x0 >= first+112 and x1 <= second-112 else 'test' if x0 >= second+112 else None)
            if not split: continue
            groups[split].append(dict(entry, split_group=f'{source_task}-{split}-strip-{y0//672}'))
        seen=set()
        for split in reversed(SPLITS):
            kept=0
            for entry in choose(groups[split],len(groups[split]),seed):
                if kept>=limits[split]: break
                key=entry['id']
                rgb=Image.open(BytesIO(member(z,matching_member(z,f'/images/{key}.jpg')))).convert('RGB')
                fingerprint=hashlib.sha256(rgb.tobytes()).hexdigest()
                if fingerprint in seen: continue
                seen.add(fingerprint)
                raw=np.asarray(Image.open(BytesIO(member(z,matching_member(z,f'/masks/{key}.png')))))
                if raw.ndim!=2 or not set(np.unique(raw)).issubset({0,1,2,3,4,255}):
                    raise ValueError('Unexpected maize segmentation class.')
                binary=np.where(raw==255,255,np.isin(raw,[1,2] if task=='stress' else [4])).astype(np.uint8)
                item=row_meta(split,entry['split_group'],f'{source_task}-2025-orthomosaic',None,None)
                item['source_patch']={k:int(entry[k]) for k in ('x0','x1','y0','y1')}
                rows.append(write_pair(folder,len(rows),rgb,Image.fromarray(binary),item))
                kept+=1
    return manifest(folder,dataset,rows,["Single orthomosaic per task; separated spatial strips with a 224-pixel buffer. No independent farm/season test.","Index-guided source masks are proxy labels, not expert-confirmed biological ground truth. RGB preview only; no synthetic masks."],
                    {"archive_checksum":meta['checksum'],"label_classes":[1,2] if task=='stress' else [4],"spatial_cut_x":[first,second],"buffer_pixels":224})


def prepared_corpus(folder, expected_index_sha256, task):
    """Verify a source-prepared corpus before any GPU work."""
    from dataset_policy import validate_commercial_source
    folder=Path(folder).resolve()
    index=folder/'checksums.json'
    if not expected_index_sha256 or sha(index)!=expected_index_sha256:
        raise ValueError('Mounted checksum inventory mismatch.')
    checks=json.loads(index.read_text('utf-8'))
    path=folder/'dataset.json'
    spec=json.loads(path.read_text('utf-8'))
    validate_commercial_source(spec,task)
    if spec.get('scope')!='public_pretraining' or spec.get('task')!=task:
        raise ValueError('Mounted task provenance mismatch.')
    names={'dataset.json'}
    for row in spec['samples']:
        names.add(row['image'])
        if 'mask' in row: names.add(row['mask'])
    if set(checks)!=names: raise ValueError('Mounted asset inventory differs.')
    for name,digest in checks.items():
        asset=(folder/name).resolve()
        if not asset.is_relative_to(folder) or sha(asset)!=digest:
            raise ValueError('Mounted asset checksum mismatch.')
    load_dataset(path,task)
    return path


def prepare_multicrop(cache,folder,limits,seed,*,train_tiles_per_image=2):
    """Plant detections from dated source locations; no site crosses partitions."""
    if not 1<=train_tiles_per_image<=8:
        raise ValueError('Training tiles per source image must be between 1 and 8.')
    _, meta=zenodo_record(4890370,'UAVmulticrop.zip')
    archive=fetch('https://zenodo.org/records/4890370/files/UAVmulticrop.zip?download=1',cache/'UAVmulticrop.zip',tuple(meta['checksum'].split(':')))
    rows=[]
    folder.mkdir(parents=True,exist_ok=True)
    with ZipFile(archive) as z:
        scenes=[]
        for name in z.namelist():
            if not name.endswith('.json'): continue
            path=PurePosixPath(name)
            match=re.fullmatch(r'\d+_(.+)_(20\d\d)_\d+',path.stem)
            if not match: raise ValueError('Unrecognized source acquisition group.')
            site,year=match.group(1),int(match.group(2))
            scenes.append((name,path,site,year))
        test_sites={site for _,_,site,year in scenes if year==2019}
        validation_sites={site for _,_,site,year in scenes if year==2018 and site not in test_sites}
        groups={split:[] for split in SPLITS}
        for name,path,site,year in scenes:
            split='test' if site in test_sites else 'validation' if site in validation_sites else 'train'
            # Preserve chronological separation; avoid older observations from held-out sites.
            if (split=='test' and year!=2019) or (split=='validation' and year!=2018): continue
            data=json.loads(member(z,name))
            if data['categories']!=[{'id':1,'name':'plant'}]: raise ValueError('Unexpected plant classes.')
            by_image=defaultdict(list)
            for ann in data['annotations']:
                if ann['category_id']!=1 or ann.get('iscrowd'): raise ValueError('Unexpected annotation.')
                by_image[ann['image_id']].append(ann['bbox'])
            for image in data['images']:
                groups[split].append({'split_group':site,'site':site,'year':year,'scene':path.stem,'path':str(path.with_suffix('')/image['file_name']),'image':image,'boxes':by_image[image['id']]})
        fingerprints=set()
        for split in reversed(SPLITS):
            candidates=choose(groups[split],len(groups[split]),seed)
            for item in candidates:
                if sum(row['split']==split for row in rows)>=limits[split]: break
                info=item['image']
                rgb=Image.open(BytesIO(member(z,item['path']))).convert('RGB')
                if rgb.size!=(info['width'],info['height']): raise ValueError('Source image dimensions differ.')
                # Preserve original pixel scale; tiles are sampled deterministically across sites.
                windows=[(x,y) for y in range(0,rgb.height-511,512) for x in range(0,rgb.width-511,512)]
                random.Random(f'{seed}:{item["path"]}').shuffle(windows)
                kept=0
                for x,y in windows:
                        if kept>=(train_tiles_per_image if split=='train' else 2): break
                        if sum(row['split']==split for row in rows)>=limits[split]: break
                        boxes=[]
                        for bx,by,bw,bh in item['boxes']:
                            l,t,r,b=max(x,bx),max(y,by),min(x+512,bx+bw),min(y+512,by+bh)
                            if r-l>=2 and b-t>=2 and (r-l)*(b-t)>=.5*bw*bh:
                                boxes.append([l-x,t-y,r-l,b-t])
                        if not boxes: continue
                        tile=rgb.crop((x,y,x+512,y+512))
                        fingerprint=hashlib.sha256(tile.tobytes()).hexdigest()
                        if fingerprint in fingerprints: continue
                        fingerprints.add(fingerprint)
                        row=row_meta(split,item['site'],item['site'],item['scene'],None)
                        row.update(image=f'rgb-{len(rows)}.png',boxes=boxes,source_year=item['year'],source_image=item['path'],source_window=[x,y,512,512])
                        tile.save(folder/row['image']); rows.append(row)
                        kept+=1
    return manifest(folder,'UAVMultiCrop',rows,["Plant counting proxy across maize, sugar beet and sunflower; exact acquisition dates absent. Source locations and years held apart. No expert-labelled row gaps."],{'archive_checksum':meta['checksum'],'split_years':{'train':'2016–2017','validation':'2018','test':'2019'},'train_tiles_per_image':train_tiles_per_image,'holdout_tiles_per_image':2})


def expand_disease(cache, folder, original, seed, additional=120):
    """Add expert-labelled plant lesions to training, leaving the NWRD benchmark unchanged."""
    original=Path(original).resolve()
    spec=json.loads((original/'dataset.json').read_text('utf-8'))
    if spec.get('dataset_id')!='NWRD' or spec.get('license')!='CC-BY-4.0':
        raise ValueError('Expected original licensed NWRD corpus.')
    load_dataset(original/'dataset.json','disease')
    _, meta=zenodo_record(14707857,'dataset.zip')
    archive=fetch('https://zenodo.org/records/14707857/files/dataset.zip?download=1',cache/'psnc-dataset.zip',tuple(meta['checksum'].split(':')))
    rows=[]
    folder.mkdir(parents=True,exist_ok=True)
    seen=set()
    for entry in spec['samples']:
        rgb=Image.open(original/entry['image']).convert('RGB')
        seen.add(hashlib.sha256(rgb.tobytes()).hexdigest())
        rows.append(write_pair(folder,len(rows),rgb,Image.open(original/entry['mask']),entry))
    with ZipFile(archive) as z:
        entries=[]
        names=set(z.namelist())
        for name in sorted(names):
            path=PurePosixPath(name)
            if path.suffix.lower() not in ('.jpg','.jpeg','.png') or '/disease_segmentation/images/' not in name.lower():
                continue
            label=str(path.parent.parent/'masks'/f'{path.stem}.png')
            if label not in names: raise ValueError(f'Source mask missing: {path.name}')
            plant=path.parent.parent.parent.name.lower()
            entries.append({'split_group':plant,'image':name,'mask':label})
        added=0
        for item in choose(entries,len(entries),seed):
            if added>=additional: break
            rgb=Image.open(BytesIO(member(z,item['image'],limit=64*1024**2))).convert('RGB')
            mask=Image.open(BytesIO(member(z,item['mask'],limit=64*1024**2)))
            if rgb.size!=mask.size: continue
            if mask.mode!='L': raise ValueError('Expected grayscale lesion mask.')
            raw=np.asarray(mask)
            intermediate=(raw>0)&(raw<255)
            if intermediate.mean()>.05:
                raise ValueError('Source mask has excessive ambiguous pixels.')
            # Source binary masks contain antialiased boundaries. Preserve
            # definite black/white labels and exclude intermediate intensities.
            binary=np.where(intermediate,255,(raw==255).astype(np.uint8)).astype(np.uint8)
            if not np.any(binary==1): continue
            # Sample a native-resolution window centered on an annotated lesion.
            ys,xs=np.where(binary==1)
            rng=random.Random(f'{seed}:{item["image"]}')
            i=rng.randrange(len(xs)); w,h=rgb.size
            x=max(0,min(int(xs[i])-256,w-512)); y=max(0,min(int(ys[i])-256,h-512))
            box=(x,y,min(w,x+512),min(h,y+512))
            crop=rgb.crop(box); target=Image.fromarray(binary).crop(box)
            if min(crop.size)<16: continue
            fingerprint=hashlib.sha256(crop.tobytes()).hexdigest()
            if fingerprint in seen: continue
            seen.add(fingerprint)
            entry=row_meta('train','PSNC-'+item['image'],None,None,None)
            entry.update(source_asset=item['image'],source_window=list(box),crop=item['split_group'])
            rows.append(write_pair(folder,len(rows),crop,target,entry))
            added+=1
    if added<30: raise ValueError('Too few independently annotated source images for the expanded corpus.')
    return manifest(folder,'NWRD-PSNC',rows,["Original NWRD validation and test images retained; additional rye/beet expert lesion masks used only for training.","No independent AgroMax farm/season acceptance; additional images are ground-level, not drone orthomosaics."],{'original_manifest_sha256':sha(original/'dataset.json'),'original_source':spec.get('source_evidence'),'psnc_archive_checksum':meta['checksum'],'additional_training_images':added})
