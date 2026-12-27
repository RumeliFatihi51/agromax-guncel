"""Small regression checks for the model admission and hardware selection rules."""
import base64
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from model_distribution import canonical, select_models, verify_manifest
from provenance import provenance, validate_model


class ModelGateTest(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name)/"test.bin"
        self.path.write_bytes(b"test artifact bytes")
        self.model = provenance("rf-detr-small", self.path, directml_supported=True, min_vram_mb=512)
        self.private = Ed25519PrivateKey.generate()
        self.public = base64.b64encode(self.private.public_key().public_bytes_raw())
        self.entry = {"kind":"field-model", "task":"emergence", "approved":True, "evaluation_sha256":"0"*64,
                      "url":"https://fixtures.example.invalid/artifact.onnx",
                      "bytes":self.path.stat().st_size, "model":self.model}

    def sign(self, entry=None):
        payload = {"version":1, "expires_at":"2030-01-01T00:00:00+00:00", "models":[entry or self.entry]}
        return {"manifest":payload, "signature":base64.b64encode(self.private.sign(canonical(payload))).decode()}

    def test_weight_hash_is_checked(self):
        self.assertEqual(validate_model(self.model, self.path), self.model)
        self.path.write_bytes(b"different")
        with self.assertRaises(ValueError):
            validate_model(self.model,self.path)

    def test_prohibited_or_unknown_sources_cannot_be_relabelled(self):
        with self.assertRaises(ValueError):
            validate_model({**self.model,"license":"AGPL-3.0"})
        for source in ("https://example.invalid/unknown.pth","https://example.invalid/d-fine_obj365.pth"):
            with self.assertRaises(ValueError):
                validate_model({**self.model,"source":source})

    def test_signature_expiry_and_approval(self):
        self.assertEqual(verify_manifest(self.sign(),self.public)["models"],[self.entry])
        altered = self.sign()
        altered["manifest"]["models"] = [{**self.entry,"task":"row_gap"}]
        with self.assertRaises(InvalidSignature):
            verify_manifest(altered,self.public)
        with self.assertRaises(ValueError):
            verify_manifest(self.sign({**self.entry,"approved":False}),self.public)
        with self.assertRaises(ValueError):
            verify_manifest(self.sign(),self.public,now=datetime(2031,1,1,tzinfo=timezone.utc))

    def test_hardware_selection_rejects_incompatible_variants(self):
        for backend, vram in (("cpu",0),("directml",256)):
            self.assertEqual(select_models([self.entry],{"backend":backend,"vram_mb":vram,"ram_mb":8000}),[])
        self.assertEqual(select_models([self.entry],{"backend":"directml","vram_mb":4096,"ram_mb":8000}),[self.entry])


if __name__ == "__main__":
    unittest.main()
