#!/usr/bin/env python3
"""Writes extension/tests/fixtures/detCodec.golden.json. Run from ml/det. Needs numpy only."""
import json
import sys
from pathlib import Path

import numpy as np

import ref_codec as ref

# 1) letterbox: a small synthetic RGBA image into a small canvas
w, h, out_h, out_w = 41, 23, 16, 28
rgba = np.random.default_rng(3).integers(0, 256, size=(h, w, 4), dtype=np.uint8)
rgba[:, :, 3] = 255
expected_px, r_small = ref.letterbox(rgba, out_h, out_w)


# 2) decode + class-aware NMS on a sparse raw tensor at the real model size
def row(ox, oy, w_cells, h_cells, obj, cls):
    v = np.zeros(15, np.float32)
    v[0], v[1], v[2], v[3], v[4] = ox, oy, np.log(w_cells), np.log(h_cells), obj
    for c, s in cls.items():
        v[5 + c] = s
    return v


HOT = {
    1000: row(0.4, 0.6, 6.0, 3.0, 0.95, {3: 0.9, 9: 0.8}),   # same rectangle, two classes: class-aware NMS keeps both
    1001: row(0.3, 0.5, 6.2, 3.1, 0.90, {3: 0.85}),          # overlaps 1000, same class, lower score: suppressed
    9620: row(0.5, 0.5, 5.0, 2.0, 0.80, {0: 0.9}),           # stride-16 anchor
    11500: row(0.2, 0.7, 4.0, 1.5, 0.70, {9: 0.6}),          # stride-32 anchor
    2000: row(0.5, 0.5, 3.0, 3.0, 0.30, {1: 0.5}),           # 0.15 < threshold: dropped
    5000: row(0.5, 0.5, 6.0, 3.0, 0.90, {3: 0.9}),           # two far-apart boxes of one class: both kept
    5100: row(0.5, 0.5, 6.0, 3.0, 0.90, {3: 0.9}),
}
raw = np.zeros((11970, 15), np.float32)
for i, v in HOT.items():
    raw[i] = v
dets = ref.decode_raw(raw, 0.75, 0.25, 0.45)

out = {
    "resize": {"w": w, "h": h, "outH": out_h, "outW": out_w, "r": r_small,
               "rgba": rgba.reshape(-1).tolist(), "expected": expected_px.reshape(-1).tolist()},
    "decode": {"r": 0.75, "scoreThr": 0.25, "nmsThr": 0.45,
               "hot": [{"i": i, "row": v.tolist()} for i, v in HOT.items()],
               "expected": dets.tolist()},
}
dest = Path(sys.argv[1] if len(sys.argv) > 1 else "../../extension/tests/fixtures/detCodec.golden.json")
dest.parent.mkdir(parents=True, exist_ok=True)
dest.write_text(json.dumps(out))
print("wrote", dest, "| expected detections:", len(dets), "(I expect 6)")