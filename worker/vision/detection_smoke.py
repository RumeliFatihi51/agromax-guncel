"""One-epoch RF-DETR worker acceptance on explicitly synthetic object labels."""
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

from detection import infer_detection, train_detection
from imagery import raster_state, sha256

with TemporaryDirectory(prefix="agromax-detection-smoke-") as tmp:
    root=Path(tmp).resolve()
    images=root/"images"
    import subprocess
    subprocess.run([sys.executable,"worker/vision/synthetic_fixture.py",str(images)],check=True)
    samples=[]
    for case in json.loads((images/"fixture.json").read_text(encoding="utf-8"))[:3]:
        path=images/(case["name"]+".tif")
        for feature in case["features"]:
            if feature["properties"]["class"]=="weed":
                feature["properties"]["class"]="object"
        samples.append({"split":case["split"],"fieldId":case["name"],"parcel":case["geometry"],
                        "image":{"key":path.relative_to(root).as_posix(),"sha256":sha256(path)},"features":case["features"]})
    model=root/"trained"
    model.mkdir()
    report=train_detection({"samples":samples,"epochs":1,"seed":42},root,model)
    assert report["candidate"]["truthCount"]>0
    assert report["baseline"]["mae"]>0
    assert (model/"model.onnx").is_file()
    sample=samples[-1]
    rgb,valid,meta=raster_state(root/sample["image"]["key"],sample["parcel"])
    result=infer_detection(rgb,valid,meta,root,model,{"files":{"model.onnx":{"key":"trained/model.onnx","sha256":sha256(model/"model.onnx")}},
                                                   "threshold":report["threshold"], "modelMetadata": report["modelMetadata"]})
    assert result["count"]>=0 and (model/"findings.geojson").is_file()
    path=Path(sys.argv[1])
    path.write_text(json.dumps({"source":"synthetic object training smoke","training":report,"inference":result},indent=2),encoding="utf-8")
    print(json.dumps(report),flush=True)
