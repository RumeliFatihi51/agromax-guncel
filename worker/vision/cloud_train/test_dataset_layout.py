"""The cloud input contract rejects split leakage, invalid masks and out-of-frame boxes."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np
from PIL import Image

import common
from dataset_layout import load_dataset


class DatasetContractTest(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.spec = self.root/"dataset.json"
        self.rows = []
        for index, split in enumerate(("train","validation","test")):
            image, mask = f"image-{index}.png", f"mask-{index}.png"
            Image.new("RGB",(24,24),(40+index,90,80)).save(self.root/image)
            labels = np.zeros((24,24),dtype=np.uint8)
            labels[3:7,4:9] = 1
            Image.fromarray(labels).save(self.root/mask)
            self.rows.append({"split":split,"image":image,"mask":mask,"field_group":f"field-{index}",
                              "flight_group":f"flight-{index}","captured_on":f"202{index+2}-06-01"})

    def load(self, task):
        self.spec.write_text(json.dumps({"task":task,"format":"folders","samples":self.rows}),encoding="utf-8")
        return load_dataset(self.spec,task)

    def test_segment_uses_only_supplied_masks(self):
        result = self.load("weed")
        self.assertEqual(result["test"][0][2].sum(),20)
        bad = self.root/self.rows[2]["mask"]
        Image.new("L",(23,24),1).save(bad)
        with self.assertRaisesRegex(ValueError,"boyutta"):
            self.load("weed")

    def test_field_flight_and_chronology_do_not_leak(self):
        test = self.rows[2]
        for key in ("field_group","flight_group","captured_on"):
            original = test[key]
            test[key] = self.rows[0][key]
            with self.assertRaises(ValueError):
                self.load("weed")
            test[key] = original

    def test_boxes_do_not_clip_silently(self):
        for row in self.rows:
            row["boxes"] = [[5,2,3,4]]
        self.assertEqual(self.load("row_gap")["test"][0][3].tolist(),[[5,2,8,6]])
        self.rows[2]["boxes"] = [[22,2,3,4]]
        with self.assertRaisesRegex(ValueError,"dışına"):
            self.load("row_gap")


if __name__ == "__main__":
    unittest.main()
