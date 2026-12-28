"""CPU-only row-gap candidates from georeferenced plant detections.

Coordinates are image pixels. A candidate is a gap between observed plants,
never a declaration that a whole undetected row or a field is damaged.
"""
import numpy as np


def row_gaps(boxes, valid, *, row_spacing, plant_spacing, angle_degrees=None,
             minimum_score=.5, gap_factor=1.8):
    """Return inspectable gaps without training or activating a model.

    Both spacings must come from the calibrated planting plan or operator.
    The orientation may be estimated from local plant pairs. Reject ambiguous
    orientations and never extrapolate beyond the observed end plants.
    """
    boxes = np.asarray(boxes, dtype=float)
    valid = np.asarray(valid, dtype=bool)
    if boxes.ndim != 2 or boxes.shape[1] != 5 or not np.isfinite(boxes).all():
        raise ValueError("Expected finite XYXY plant boxes and confidence.")
    if valid.ndim != 2 or not np.isfinite([row_spacing, plant_spacing, minimum_score, gap_factor]).all():
        raise ValueError("Invalid reviewed mask or spacing.")
    if min(row_spacing, plant_spacing) <= 0 or not 0 <= minimum_score <= 1 or gap_factor <= 1:
        raise ValueError("Positive spacing and a valid confidence threshold are required.")
    if np.any(boxes[:, 2:4] <= boxes[:, :2]) or np.any((boxes[:, 4] < 0) | (boxes[:, 4] > 1)):
        raise ValueError("Invalid boxes or confidence.")
    selected = boxes[boxes[:, 4] >= minimum_score]
    centers = (selected[:, :2] + selected[:, 2:4]) / 2
    width, height = valid.shape[1], valid.shape[0]
    inside = ((centers[:, 0] >= 0) & (centers[:, 0] < width) &
              (centers[:, 1] >= 0) & (centers[:, 1] < height))
    selected, centers = selected[inside], centers[inside]
    observed = valid[centers[:, 1].astype(int), centers[:, 0].astype(int)]
    selected, centers = selected[observed], centers[observed]
    result = {"status": "candidate", "approved": False, "plantCount": len(centers),
              "angleDegrees": None, "gaps": [], "reason": None}
    if len(centers) < 4:
        return {**result, "reason": "Insufficient reviewed plant detections."}
    if len(centers) > 4000:
        raise ValueError("Row analysis exceeds plant limit.")
    if angle_degrees is None:
        # Only nearby pairs of approximately one planting interval provide
        # heading evidence. A second strong heading makes the result uncertain.
        offsets = centers[:, None, :] - centers[None, :, :]
        distances = np.linalg.norm(offsets, axis=2)
        pairs = np.triu((distances >= .55*plant_spacing) &
                        (distances <= 1.45*plant_spacing), 1)
        vectors = offsets[pairs]
        if len(vectors) < 3:
            return {**result, "reason": "Insufficient planting-direction evidence."}
        headings = np.arctan2(vectors[:, 1], vectors[:, 0]) % np.pi
        strength = np.mean(np.exp(2j*headings))
        if abs(strength) < .65:
            return {**result, "reason": "Ambiguous row orientation; provide surveyed heading."}
        angle = np.angle(strength)/2
    else:
        if not np.isfinite(angle_degrees):
            raise ValueError("Invalid row heading.")
        angle = np.deg2rad(angle_degrees % 180)
    along = np.array([np.cos(angle), np.sin(angle)])
    across = np.array([-along[1], along[0]])
    u, v = centers @ along, centers @ across
    phase = np.mean(np.exp(2j*np.pi*v/row_spacing))
    if abs(phase) < .65:
        return {**result, "reason": "Detections do not support a regularly spaced row grid."}
    origin = np.angle(phase)*row_spacing/(2*np.pi)
    rows = np.rint((v-origin)/row_spacing).astype(int)
    accepted = np.abs(v-origin-rows*row_spacing) <= .23*row_spacing
    result["angleDegrees"] = float(np.rad2deg(angle) % 180)
    for row in np.unique(rows[accepted]):
        indices = np.flatnonzero(accepted & (rows == row))
        indices = indices[np.argsort(u[indices], kind="stable")]
        if len(indices) < 3:
            continue
        for left, right in zip(indices[:-1], indices[1:]):
            length = u[right]-u[left]
            if length < gap_factor*plant_spacing:
                continue
            missing = max(1, round(length/plant_spacing)-1)
            points = np.linspace(centers[left], centers[right], max(2, int(np.ceil(length))+1))
            if not valid[points[:,1].astype(int), points[:,0].astype(int)].all():
                continue
            result["gaps"].append({"row": int(row), "start": centers[left].tolist(),
                "end": centers[right].tolist(), "lengthPixels": float(length),
                "estimatedMissingPlants": int(missing),
                "endpointConfidence": float(min(selected[left,4],selected[right,4]))})
    if not result["gaps"]:
        result["reason"] = "No supported interior gap in reviewed rows."
    return result


if __name__ == '__main__':
    import argparse
    import json
    from pathlib import Path
    parser=argparse.ArgumentParser(description='Unapproved row-gap inspection from detection tensors.')
    parser.add_argument('detections',type=Path,help='NPZ containing XYXY-score boxes and reviewed valid mask')
    parser.add_argument('output',type=Path)
    parser.add_argument('--row-spacing',type=float,required=True)
    parser.add_argument('--plant-spacing',type=float,required=True)
    parser.add_argument('--heading',type=float)
    args=parser.parse_args()
    with np.load(args.detections,allow_pickle=False) as data:
        result=row_gaps(data['boxes'],data['valid'],row_spacing=args.row_spacing,
                        plant_spacing=args.plant_spacing,angle_degrees=args.heading)
    args.output.write_text(json.dumps(result,indent=2,allow_nan=False),encoding='utf-8')
