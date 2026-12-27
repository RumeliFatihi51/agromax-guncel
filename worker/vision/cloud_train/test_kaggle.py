"""Offline contract tests; test fixtures are never used as training evidence."""
import ast
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import numpy as np
from PIL import Image

import common
from kaggle_datasets import prepare_flood,prepare_rust,sha
from provenance import provenance
from verify_bundle import verify_bundle


class KaggleContractTest(unittest.TestCase):
    def test_notebook(self):
        book=json.loads(Path(__file__).with_name("agromax_kaggle_train.ipynb").read_text("utf-8"))
        self.assertEqual(book["nbformat"],4)
        for cell in book["cells"]:
            if cell["cell_type"]=="code":
                ast.parse("".join(cell["source"]))
                self.assertEqual(cell["outputs"],[])
                self.assertIsNone(cell["execution_count"])
        metadata=json.loads(Path(__file__).with_name("kernel-metadata.json").read_text("utf-8"))
        self.assertTrue(all(metadata[key] is True for key in ("enable_gpu","enable_internet","is_private")))

    def test_rust_requires_opt_in(self):
        with TemporaryDirectory() as folder, patch("kaggle_datasets.zenodo_record",return_value=({},{})), patch("kaggle_datasets.fetch") as fetch:
            self.assertIsNone(prepare_rust(Path(folder),Path(folder),{},0))
            fetch.assert_not_called()

    def test_flood_official_folder_contract(self):
        with TemporaryDirectory() as folder:
            root=Path(folder)
            archive=root/"flood.zip"
            with ZipFile(archive,"w") as z:
                for index,split in enumerate(("train","validation","test")):
                    image=Image.new("RGB",(32,32),(40+index,70,80))
                    mask=np.zeros((32,32),dtype=np.uint8)
                    mask[3:8,2:6]=5
                    for path,picture in ((f"{split}/{split}-org-img/01.jpg",image),
                                         (f"{split}/{split}-label-img/01_lab.png",Image.fromarray(mask))):
                        handle=BytesIO()
                        picture.save(handle,format="JPEG" if path.endswith(".jpg") else "PNG")
                        z.writestr(path,handle.getvalue())
            with patch("kaggle_datasets.get_text",return_value="https://cdla.io/permissive-1-0/"):
                spec=prepare_flood(root,root/"output",{s:1 for s in ("train","validation","test")},0,archive)
            value=json.loads(spec.read_text("utf-8"))
            self.assertEqual(value["scope"],"public_pretraining")
            self.assertTrue(all(row["captured_on"] is None for row in value["samples"]))
            self.assertEqual(value["source_evidence"]["archive_sha256"],sha(archive))

    def test_bundle_rejects_approval_and_digest_mismatch(self):
        with TemporaryDirectory() as folder:
            root=Path(folder)
            artifact=root/"model.fp32.onnx"
            artifact.write_bytes(b"fixture bytes, not a trained model")
            spec={"task":"wheat_head","format":"folders","scope":"public_pretraining","dataset_id":"GWHD2021","license":"CC-BY-4.0"}
            dataset=json.dumps(spec).encode()
            report={"task":"wheat_head","approved":False,"publication":{"eligible":False},"dataset_scope":"public_pretraining","dataset_id":"GWHD2021",
                    "dataset_manifest_sha256":sha256(dataset).hexdigest(),
                    "evaluation":{"architecture":"rf-detr-small","candidate":{"map":.1,"map50":.2,"mae":1,"precision":.2,"recall":.4}}}
            def bundle():
                evaluation=json.dumps(report).encode()
                manifest={"status":"candidate","dataset_scope":"public_pretraining","models":[{"model":provenance("rf-detr-small",artifact),
                          "kind":"pretraining-candidate","task":"wheat_head","precision":"fp32","file":artifact.name,
                          "bytes":artifact.stat().st_size,"approved":False,"evaluation_sha256":sha256(evaluation).hexdigest()}]}
                files={"wheat_head/model.fp32.onnx":artifact.read_bytes(),"wheat_head/models-manifest.draft.json":json.dumps(manifest).encode(),
                       "wheat_head/evaluation.json":evaluation,"wheat_head/dataset-provenance.json":dataset}
                out=root/"bundle.zip"
                with ZipFile(out,"w") as z:
                    for name,contents in files.items():z.writestr(name,contents)
                    z.writestr("checksums.json",json.dumps({name:sha256(contents).hexdigest() for name,contents in files.items()}))
                return out
            self.assertFalse(verify_bundle(bundle())[0]["approved"])
            report["publication"]["eligible"]=True
            with self.assertRaises(ValueError):verify_bundle(bundle())
            report["publication"]["eligible"]=False
            report["dataset_manifest_sha256"]="0"*64
            with self.assertRaises(ValueError):verify_bundle(bundle())


if __name__=="__main__":
    unittest.main()
