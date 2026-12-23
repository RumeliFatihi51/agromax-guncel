import json
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from dino_tasks import infer_dino, train_dino
from imagery import raster_state, sha256

with TemporaryDirectory(prefix="agromax-dino-smoke-") as tmp:
    root=Path(tmp).resolve()
    subprocess.run([sys.executable,"worker/vision/synthetic_fixture.py",str(root)],check=True)
    choices=json.loads((root/"fixture.json").read_text(encoding="utf-8"))[:3]
    samples=[]
    for case in choices:
        path=root/(case["name"]+".tif")
        samples.append({"split":case["split"],"fieldId":case["name"],"parcel":case["geometry"],
                        "image":{"key":path.name,"sha256":sha256(path)},"features":case["features"]})
    folder=root/"trained"; folder.mkdir()
    model=train_dino({"samples":samples,"epochs":1,"seed":42},root,folder)
    expected = "dinov2-base" if "--expect-base" in sys.argv[2:] else "dinov2-large"
    assert model["architecture"] == expected and model["onnxMaxDifference"] < .0001
    if expected == "dinov2-base":
        assert model["accelerator"]["fallbackReason"] and model["accelerator"]["backend"] == "DirectML"
    sample=samples[-1]
    rgb,valid,profile=raster_state(root/sample["image"]["key"],sample["parcel"])
    model["files"]={"model.onnx":{"key":"trained/model.onnx","sha256":sha256(folder/"model.onnx")}}
    result=infer_dino(rgb,valid,profile,root,folder,model)
    assert result["validPixels"]>0 and (folder/"mask.tif").exists()
    Path(sys.argv[1]).write_text(json.dumps({"source":"synthetic worker smoke","train":model,"infer":result},indent=2),encoding="utf-8")
