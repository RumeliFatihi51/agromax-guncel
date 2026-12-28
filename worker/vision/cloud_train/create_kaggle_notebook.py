"""Generate a plain, output-free Kaggle notebook. No secrets or model bytes."""
from pathlib import Path
import json
import textwrap

cells=[]
def md(value):
    cells.append({"cell_type":"markdown","metadata":{},"source":textwrap.dedent(value).strip().splitlines(keepends=True)})
def code(value):
    cells.append({"cell_type":"code","metadata":{},"execution_count":None,"outputs":[],"source":textwrap.dedent(value).strip().splitlines(keepends=True)})

md("""
# AgroMax · Kaggle T4 ×2 | Commercially permitted image pretraining

Select GPU T4 ×2 and enable Internet. Run all cells. Source datasets have public data licenses checked below; weights are independently SHA-256 pinned. All exported models are **unsigned, unapproved candidates**. GWHD is wheat-head counting, FloodNet is surface-water / flooded infrastructure pretraining, and WeedsGalore is one study field. The official public holdout does not replace field-level acceptance. No protected agricultural operations are initiated.
""")
code("""
from pathlib import Path
import os, sys, json, subprocess, importlib.metadata as metadata, hashlib, shutil, tempfile
from packaging.requirements import Requirement

WORK = Path("/kaggle/working")
# Keep downloaded archives, training caches and installed dependencies out
# of Kaggle's published notebook outputs.
TEMP_ROOT = Path("/kaggle/temp")
SCRATCH = (TEMP_ROOT if TEMP_ROOT.is_dir() and os.access(TEMP_ROOT,os.W_OK) else Path(tempfile.gettempdir()))/"agromax"
SCRATCH.mkdir(parents=True,exist_ok=True)
REPO_URL = "https://github.com/RumeliFatihi51/agromax-guncel.git"
REPO_REF = "main"  # Optionally pin a full commit hash.
TASKS_TO_RUN = ["weed", "wheat_head", "flood", "disease"]
ALLOW_NWRD = False
DRY_RUN_EPOCHS = None  # Set to 1 for smoke run; never release these results.
SEED = 20261214
DINO_ARCHITECTURE = "dinov2-large"
DINO_EPOCHS = 35
DETECTOR_EPOCHS = 45
DINO_BATCH_SIZE = 2  # Gradient accumulation, one tile at a time.
DETECTOR_BATCH_SIZE = 2
DINO_LR = 0.002
DETECTOR_LR = 0.0003
# Bounded starter corpus; GWHD selects every sampled acquisition domain.
LIMITS = {
    "weed": {"train":104,"validation":26,"test":26},
    "wheat_head":{"train":70,"validation":20,"test":20},
    "flood":{"train":100,"validation":30,"test":30},
    "disease":{"train":60,"validation":20,"test":30},
    "stress":{"train":104,"validation":26,"test":26},
    "emergence":{"train":70,"validation":20,"test":20},
}
# Optional mount of the ORIGINAL published zip archives in a private Kaggle dataset.
GWHD_ARCHIVE = None
GWHD_PREPARED_CORPUS = None
GWHD_PREPARED_CHECKSUMS_SHA256 = None
FLOOD_ARCHIVE = None
# Optional source-verified local preparations, mounted as private datasets.
PREPARED_CORPORA = {}  # task: [absolute folder, pinned index SHA-256]
MAX_TASK_SECONDS = 10800  # bounded GPU use per task; no automatic retry
# Each task gets a separate process and GPU. Set False for lower total RAM usage.
PARALLEL_GPUS = True
""")
code("""
import torch, torchvision
if not torch.cuda.is_available():
    raise RuntimeError("Enable Kaggle NVIDIA GPU T4 x2 before running.")
GPU_IDS = list(range(torch.cuda.device_count()))
for device in GPU_IDS:
    free,total = torch.cuda.mem_get_info(device)
    print(device,torch.cuda.get_device_name(device),round(free/2**30,2),"GiB free /",round(total/2**30,2),"GiB")
original_torch = (torch.__version__,torchvision.__version__,torch.version.cuda)
if len(GPU_IDS) < 2:
    print("Only one GPU available; tasks will run sequentially.")
REPO=SCRATCH/"agromax-src"
if not REPO.exists():
    subprocess.run(["git","clone","--filter=blob:none","--no-checkout",REPO_URL,str(REPO)],check=True)
    subprocess.run(["git","-C",str(REPO),"sparse-checkout","init","--cone"],check=True)
    subprocess.run(["git","-C",str(REPO),"sparse-checkout","set","worker/vision"],check=True)
    subprocess.run(["git","-C",str(REPO),"checkout",REPO_REF],check=True)
else:
    subprocess.run(["git","-C",str(REPO),"fetch","origin",REPO_REF],check=True)
    subprocess.run(["git","-C",str(REPO),"checkout","--detach","FETCH_HEAD"],check=True)
revision=subprocess.check_output(["git","-C",str(REPO),"rev-parse","HEAD"],text=True).strip()
print("Training source commit",revision)
CLOUD=REPO/"worker/vision/cloud_train"
sys.path.insert(0,str(CLOUD))
# Reuse Kaggle's installed packages. Isolate only missing/incompatible
# dependencies (e.g. RF-DETR requires albumentations 1.x).
requirements=["rasterio>=1.4,<2","shapely>=2,<3","timm>=1,<2","safetensors>=0.5,<1",
              "onnx>=1.17,<2","onnxruntime>=1.20,<2","requests>=2.32,<3",
              "pyarrow>=17","rfdetr==1.5.2","transformers==4.57.6","peft==0.18.0",
              "albumentations>=1,<2","cryptography>=44","onnxconverter-common>=1.15,<2"]
missing=[]
for value in requirements:
    requirement=Requirement(value)
    try:
        version=metadata.version(requirement.name)
    except metadata.PackageNotFoundError:
        missing.append(value)
        continue
    if not requirement.specifier.contains(version,prereleases=True):
        missing.append(value)
        print("Compatibility overlay required:",requirement.name,version)
# The base Python/CUDA image is never modified. The overlay inherits
# system packages; only necessary dependencies are installed locally.
PYTHON_BIN=sys.executable
if missing:
    import venv
    overlay=Path(tempfile.mkdtemp(prefix="agromax-deps-",dir=SCRATCH))
    # Kaggle's Debian Python image can omit ensurepip. Use the already
    # installed base pip to target the isolated environment instead.
    venv.EnvBuilder(system_site_packages=True,with_pip=False).create(overlay)
    PYTHON_BIN=str(overlay/"bin"/"python")
    constraints=SCRATCH/"agromax-cuda-constraints.txt"
    from packaging.utils import canonicalize_name
    import numpy
    protected={"torch","torchvision","torchaudio","triton","numpy"}
    installed={canonicalize_name(d.metadata["Name"]) for d in metadata.distributions() if d.metadata.get("Name")}
    names={name for name in installed if name in protected or name.startswith("nvidia-")}
    # Kaggle may have stale duplicate dist-info directories. Pin one
    # resolved installed version per name, preferring actual imports.
    versions={name:metadata.version(name) for name in names}
    versions.update(torch=torch.__version__,torchvision=torchvision.__version__,numpy=numpy.__version__)
    constraints.write_text("\\n".join(f"{name}=={version}" for name,version in sorted(versions.items())))
    subprocess.run([sys.executable,"-m","pip","--python",PYTHON_BIN,"install","--constraint",str(constraints),*missing],check=True)
    site_path=subprocess.check_output([PYTHON_BIN,"-c","import sysconfig; print(sysconfig.get_paths()['purelib'])"],text=True).strip()
    sys.path.insert(0,site_path)
actual=subprocess.check_output([PYTHON_BIN,"-c","import torch, torchvision, rfdetr, timm, onnx, rasterio; import json; print(json.dumps([torch.__version__,torchvision.__version__,torch.version.cuda]))"],text=True)
assert tuple(json.loads(actual.strip().splitlines()[-1]))==original_torch
assert original_torch == (torch.__version__,torchvision.__version__,torch.version.cuda)
print("Original CUDA/PyTorch environment preserved.")
""")
code("""
import common
from provenance import SOURCES,provenance,validate_model
from dino import BACKBONE_HASHES
from rfdetr_small import PRETRAIN_SHA256
from kaggle_datasets import fetch,sha,prepare_weeds,prepare_gwhd,prepare_flood,prepare_rust
CACHE=SCRATCH/"agromax-cache"
WEIGHTS=CACHE/"weights"
SESSION=Path(tempfile.mkdtemp(prefix="agromax-run-",dir=SCRATCH))
DATA=SESSION/"data"
RUNS=SESSION/"runs"
PACK=SESSION/"candidates"
for p in (WEIGHTS,DATA,RUNS,PACK): p.mkdir(parents=True,exist_ok=True)
weight_specs={
 "AGROMAX_RFDETR_SMALL":("rf-detr-small",SOURCES["rf-detr-small"],PRETRAIN_SHA256,"rf-detr-small.pth"),
 "AGROMAX_DINO_LARGE":("dinov2-large",SOURCES["dinov2-large"].replace("/tree/","/resolve/")+"/model.safetensors",BACKBONE_HASHES["dinov2-large"],"dinov2-large.safetensors"),
 "AGROMAX_DINO_BASE":("dinov2-base",SOURCES["dinov2-base"].replace("/tree/","/resolve/")+"/model.safetensors",BACKBONE_HASHES["dinov2-base"],"dinov2-base.safetensors"),
}
for key,(architecture,url,digest,name) in weight_specs.items():
    file=fetch(url,WEIGHTS/name,("sha256",digest),limit=2*1024**3)
    validate_model(provenance(architecture,file),file)
    os.environ[key]=str(file)
    os.environ[key+"_SHA256"]=digest
    print(architecture,"Apache-2.0",digest)
""")
md("""
## Licensed source data

The public-pretraining manifests use the AgroMax dataset contract. They preserve actual acquisition fields and explicitly represent absent dates as null. When a source shares a single field/flight or event, official spatial/session partitions are preserved and the acceptance caveat is recorded. No invented dates, farm IDs or commercial eligibility.

- [WeedsGalore license](https://doidata.gfz.de/weedsgalore_e_celikkan_2024/README.md)
- [GWHD 2021](https://zenodo.org/records/5092309) · COCO-style XYWH, original challenge domains
- [FloodNet](https://github.com/BinaLab/FloodNet-Supervised_v1.0) · official labelled archive; optional mounted ZIP
- [NWRD](https://zenodo.org/records/21672928) · metadata license printed before any download; explicit opt in
""")
code("""
from kaggle_datasets import prepare_weeds,prepare_gwhd,prepared_gwhd,prepare_flood,prepare_rust,prepare_maize,prepared_corpus,prepare_multicrop
builders={
 "weed":lambda:prepare_weeds(CACHE,DATA/"weed",LIMITS["weed"],SEED),
 "wheat_head":lambda:prepared_gwhd(GWHD_PREPARED_CORPUS,GWHD_PREPARED_CHECKSUMS_SHA256) if GWHD_PREPARED_CORPUS else prepare_gwhd(CACHE,DATA/"wheat_head",LIMITS["wheat_head"],SEED,GWHD_ARCHIVE),
 "flood":lambda:prepare_flood(CACHE,DATA/"flood",LIMITS["flood"],SEED,FLOOD_ARCHIVE),
 "disease":lambda:prepare_rust(CACHE,DATA/"disease",LIMITS["disease"],SEED,ALLOW_NWRD),
 "stress":lambda:prepare_maize(CACHE,DATA/"stress",LIMITS["stress"],SEED),
 "emergence":lambda:prepare_multicrop(CACHE,DATA/"emergence",LIMITS["emergence"],SEED),
}
manifests={}
outcomes={}
for task in TASKS_TO_RUN:
    try:
        path=prepared_corpus(*PREPARED_CORPORA[task],task) if task in PREPARED_CORPORA else builders[task]()
        if path is None:
            outcomes[task]={"status":"skipped","reason":"Explicit dataset approval disabled"}
        else:
            manifests[task]=path
    except Exception as error:
        outcomes[task]={"status":"data_preparation_failed","error":type(error).__name__,"message":str(error)[:500]}
        print(task,outcomes[task])
if not manifests:
    raise RuntimeError("No licensed dataset could be prepared.")
""")
md("""
## Restricted archive benchmark — disabled

MSDD, CropAndWeed and Agriculture-Vision are excluded from this commercial notebook. If a separate research-only environment is ever authorized, check their current terms and use isolated models, data and metrics. No files from those sets are downloaded or consumed by this notebook.
""")
code("""
# Intentional closed benchmark cell: no executable restricted dataset path.
ALLOW_RESTRICTED_RESEARCH = False
assert not ALLOW_RESTRICTED_RESEARCH, "Use a separate research project after permission review."
""")
md("""
## Reproducible GPU training

RF-DETR uses 45 epochs by default and the best validation mAP checkpoint; DINOv2 uses 35 epochs, FP16 automatic mixed precision and gradient scaling, cosine LR, Focal/Dice and early stopping. Each parallel subprocess sees only its own GPU. For T4 memory pressure, DINO falls back from Large to Base. Set DRY_RUN_EPOCHS for a smoke run. Training logs are saved by task; failed tasks are never assigned fabricated metrics.
""")
code("""
from concurrent.futures import ThreadPoolExecutor,as_completed
import queue
gpu_queue=queue.Queue()
for gpu in GPU_IDS if PARALLEL_GPUS else GPU_IDS[:1]: gpu_queue.put(gpu)
def run_task(task,path):
    gpu=gpu_queue.get()
    try:
        detector=task in ("wheat_head","emergence")
        count=DRY_RUN_EPOCHS if DRY_RUN_EPOCHS is not None else (DETECTOR_EPOCHS if detector else DINO_EPOCHS)
        args=[PYTHON_BIN,str(CLOUD/("train_detector_cloud.py" if detector else "train_dino_cloud.py")),
              task,str(path),str(RUNS/task),"--epochs",str(count),"--seed",str(SEED),
              "--batch-size",str(DETECTOR_BATCH_SIZE if detector else DINO_BATCH_SIZE),
              "--lr",str(DETECTOR_LR if detector else DINO_LR)]
        if not detector: args+=["--architecture",DINO_ARCHITECTURE,"--adaptation","last-block"]
        env=dict(os.environ,CUDA_VISIBLE_DEVICES=str(gpu),PYTHONHASHSEED=str(SEED),PYTHONUNBUFFERED="1")
        log=RUNS/(task+".log")
        print(task,"GPU",gpu,"epochs",count,flush=True)
        with log.open("w") as file:
            try:
                result=subprocess.run(args,cwd=REPO,env=env,stdout=file,stderr=subprocess.STDOUT,timeout=MAX_TASK_SECONDS)
            except subprocess.TimeoutExpired:
                return task,{"status":"training_timeout","log":log.name,"seconds":MAX_TASK_SECONDS}
        if result.returncode:
            tail="\\n".join(log.read_text(encoding="utf-8",errors="replace").splitlines()[-35:])[-8000:]
            print(f"{task} failed (exit {result.returncode}): {tail}",flush=True)
            return task,{"status":"training_failed","exit_code":result.returncode,"log":log.name,"error_tail":tail}
        return task,{"status":"trained","log":log.name,"source_revision":revision,"dry_run":DRY_RUN_EPOCHS is not None}
    finally:
        gpu_queue.put(gpu)
with ThreadPoolExecutor(max_workers=len(GPU_IDS) if PARALLEL_GPUS else 1) as pool:
    pending={pool.submit(run_task,task,path):task for task,path in manifests.items()}
    for future in as_completed(pending):
        task,outcome=future.result()
        outcomes[task]=outcome
        print(task,outcome,flush=True)
""")
md("""
## Candidate packaging and verification

RF-DETR is retained as FP32 ONNX only. For DINO, both the evaluated FP32 and an FP16 candidate are included only when parity passes. A rejected FP16 conversion leaves the validated FP32 artifact. A bundle includes weights, unsigned draft manifests, evaluation, license references, hashes and logs. Historical metrics are shown with their original source; different holdouts cannot support a direct improvement claim.
""")
code("""
import zipfile
from verify_bundle import inventory,verify_bundle
for task,path in manifests.items():
    log=RUNS/(task+".log")
    if log.is_file(): shutil.copyfile(log,PACK/(task+"-training.log"))
    if outcomes.get(task,{}).get("status")!="trained":
        # A trained but rejected head is useful for continued export diagnosis.
        # Keep it under an explicit non-candidate name; never publish it.
        for filename in ("model.safetensors","export-diagnostic.npz"):
            artifact=RUNS/task/filename
            if artifact.is_file(): shutil.copyfile(artifact,PACK/(task+"-rejected-"+filename))
        continue
    target=PACK/task
    result=subprocess.run([PYTHON_BIN,str(CLOUD/"export_and_pack.py"),str(RUNS/task),str(target)],cwd=REPO)
    if result.returncode:
        outcomes[task]["status"]="pack_failed"
        continue
    shutil.copyfile(path,target/"dataset-provenance.json")
    shutil.copyfile(RUNS/(task+".log"),target/"training.log")
    shutil.copyfile(REPO/"worker/vision/MODEL-NOTICES.md",target/"MODEL-NOTICES.md")
    shutil.copyfile(REPO/"worker/vision/MODEL-LICENSE-Apache-2.0.txt",target/"MODEL-LICENSE-Apache-2.0.txt")
    outcomes[task]["status"]="candidate"
    outcomes[task]["approved"]=False
comparison=inventory(PACK)
print(json.dumps(comparison,indent=2,ensure_ascii=False))
(PACK/"comparison.json").write_text(json.dumps(comparison,indent=2,ensure_ascii=False))
(PACK/"run-status.json").write_text(json.dumps({"revision":revision,"outcomes":outcomes,"config":{
 "seed":SEED,"dry_run_epochs":DRY_RUN_EPOCHS,"dino_epochs":DINO_EPOCHS,"detector_epochs":DETECTOR_EPOCHS,
 "dino_batch_size":DINO_BATCH_SIZE,"detector_batch_size":DETECTOR_BATCH_SIZE,"dino_lr":DINO_LR,"detector_lr":DETECTOR_LR}},indent=2))
# Only fully evaluated artifact directories enter the bundle.
files=[p for p in PACK.rglob("*") if p.is_file() and (p.parent==PACK or outcomes.get(p.relative_to(PACK).parts[0],{}).get("status")=="candidate")]
checks={p.relative_to(PACK).as_posix():sha(p) for p in files}
bundle=WORK/"agromax_release_bundle.zip"
with zipfile.ZipFile(bundle,"w",compression=zipfile.ZIP_STORED,allowZip64=True) as zip_out:
    for p in files: zip_out.write(p,p.relative_to(PACK).as_posix())
    zip_out.writestr("checksums.json",json.dumps(checks,indent=2))
if comparison:
    print("Verified candidates:", verify_bundle(bundle))
else:
    print("No evaluated candidate; zip contains only status evidence.")
(bundle.with_suffix(".zip.sha256")).write_text(sha(bundle)+"  "+bundle.name+"\\n")
print(bundle, sha(bundle))
""")
md("""
Download **agromax_release_bundle.zip** and its SHA-256 sidecar from Output. The manifest is an unapproved candidate artifact. Further target-field data and manual approval are required. Kaggle GPU quota, download availability, and the reproducibility of the specific CUDA image are service-side constraints.
""")

book={"cells":cells,"metadata":{"kernelspec":{"display_name":"Python 3","language":"python","name":"python3"},
                              "language_info":{"name":"python","version":"3"},
                              "kaggle":{"accelerator":"gpu","isInternetEnabled":True,"isGpuEnabled":True}},
      "nbformat":4,"nbformat_minor":4}
Path(__file__).with_name("agromax_kaggle_train.ipynb").write_text(json.dumps(book,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
