"""Opt-in private Kaggle CLI run. Credentials are never printed or persisted here."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

def command(cli,*args,capture=False):
    return subprocess.run([cli,*args],text=True,check=True,
                          stdout=subprocess.PIPE if capture else None,stderr=subprocess.PIPE if capture else None)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--username",required=True,help="Kaggle public username slug; no keys.")
    parser.add_argument("--output",type=Path,default=Path("data/vision-kaggle-out"))
    parser.add_argument("--poll-seconds",type=int,default=60)
    parser.add_argument("--timeout-hours",type=float,default=14)
    args=parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9_-]+",args.username):
        raise ValueError("Invalid Kaggle username slug.")
    cli=shutil.which("kaggle")
    if not cli:
        raise SystemExit("Kaggle CLI absent. Install the official CLI and configure authentication first.")
    # Authenticated identity probe using a harmless listing; errors stay private.
    try:
        command(cli,"kernels","list","--mine",capture=True)
    except subprocess.CalledProcessError:
        raise SystemExit("Kaggle authentication failed. Configure official CLI credentials locally.")
    directory=Path(__file__).resolve().parent
    with tempfile.TemporaryDirectory(prefix="agromax-kaggle-") as scratch:
        stage=Path(scratch)
        meta=json.loads((directory/"kernel-metadata.json").read_text("utf-8-sig"))
        kernel=args.username.lower()+"/agromax-vision-training"
        meta["id"]=kernel
        assert meta["is_private"] is True
        (stage/"kernel-metadata.json").write_text(json.dumps(meta,indent=2),encoding="utf-8")
        shutil.copyfile(directory/meta["code_file"],stage/meta["code_file"])
        command(cli,"kernels","push","-p",str(stage),"--accelerator","NvidiaTeslaT4")
    deadline=time.monotonic()+args.timeout_hours*3600
    while time.monotonic()<deadline:
        response=command(cli,"kernels","status",kernel,capture=True).stdout.lower()
        if "complete" in response:
            break
        if any(word in response for word in ("error","failed","cancelled","canceled")):
            raise SystemExit("Kaggle job stopped with an error. Inspect private kernel logs; no models downloaded.")
        print("Private kernel pending/running.",flush=True)
        time.sleep(max(20,args.poll_seconds))
    else:
        raise SystemExit("Kaggle wait timed out; kernel state is unchanged.")
    args.output.mkdir(parents=True,exist_ok=True)
    command(cli,"kernels","output",kernel,"-p",str(args.output),"--file-pattern",r"agromax_release_bundle\.zip(?:\.sha256)?$")
    from verify_bundle import verify_bundle
    from provenance import sha256
    bundle=args.output/"agromax_release_bundle.zip"
    expected=(args.output/"agromax_release_bundle.zip.sha256").read_text("utf-8").split()[0]
    if sha256(bundle)!=expected:
        raise ValueError("Kaggle bundle digest mismatch.")
    print(json.dumps(verify_bundle(bundle),ensure_ascii=False,indent=2))

if __name__=="__main__":main()
