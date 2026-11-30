#!/usr/bin/env python3
"""Checks ref_codec against YOLOX's own code. Usage: python verify_ref_codec.py model.onnx "images/*.png" """
import glob
import sys

import cv2
import numpy as np
import onnxruntime as ort
from yolox.data.data_augment import preproc
from yolox.utils import demo_postprocess, multiclass_nms

import ref_codec as ref

sess = ort.InferenceSession(sys.argv[1], providers=["CPUExecutionProvider"])
files = sorted(glob.glob(sys.argv[2]))[:20]
worst_pix, same, worst_box = 0.0, 0, 0.0
for f in files:
    img = cv2.imread(f)
    x, r = preproc(img, (ref.H, ref.W))
    mine, _ = ref.letterbox(cv2.cvtColor(img, cv2.COLOR_BGR2RGBA))
    worst_pix = max(worst_pix, float(np.abs(x - mine).max()))
    raw = sess.run(None, {sess.get_inputs()[0].name: x[None].astype(np.float32)})[0]   # same input to both decoders
    p = demo_postprocess(raw.copy(), (ref.H, ref.W))[0]
    b, s = p[:, :4], p[:, 4:5] * p[:, 5:]
    xy = np.stack([b[:, 0] - b[:, 2] / 2, b[:, 1] - b[:, 3] / 2, b[:, 0] + b[:, 2] / 2, b[:, 1] + b[:, 3] / 2], 1) / r
    true = multiclass_nms(xy, s, nms_thr=0.45, score_thr=0.25, class_agnostic=False)
    true = np.zeros((0, 6)) if true is None else true
    mine_d = ref.decode_raw(raw, r, 0.25, 0.45)
    if true.shape == mine_d.shape:
        same += 1
        if len(true):
            order = lambda d: np.lexsort((-d[:, 4], d[:, 5]))
            worst_box = max(worst_box, float(np.abs(true[order(true)] - mine_d[order(mine_d)]).max()))
print(f"images checked: {len(files)}")
print(f"letterbox: max pixel difference vs YOLOX preproc = {worst_pix}  (expect <= 2)")
print(f"decode+NMS: identical detection count on {same}/{len(files)} images, worst coordinate/score difference = {worst_box:.5f}  (expect < 0.01)")