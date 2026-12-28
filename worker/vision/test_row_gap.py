import unittest
import numpy as np
from row_gap import row_gaps


class RowGapTest(unittest.TestCase):
    def test_candidate_and_cloud_mask(self):
        points = [(x,y) for y in (20,60,100) for x in (10,20,30,50,60,70)]
        boxes = np.array([[x-1,y-1,x+1,y+1,.95] for x,y in points])
        valid = np.ones((120,90), dtype=bool)
        result = row_gaps(boxes, valid, row_spacing=40, plant_spacing=10)
        self.assertFalse(result['approved'])
        self.assertEqual(len(result['gaps']), 3)
        self.assertEqual(result['gaps'][0]['estimatedMissingPlants'], 1)
        valid[:,40] = False
        self.assertEqual(row_gaps(boxes, valid, row_spacing=40, plant_spacing=10)['gaps'], [])

    def test_insufficient(self):
        result = row_gaps(np.empty((0,5)), np.ones((30,30),bool), row_spacing=10, plant_spacing=5)
        self.assertIsNotNone(result['reason'])
        self.assertFalse(result['approved'])


if __name__ == '__main__':
    unittest.main()
