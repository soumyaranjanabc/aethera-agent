"""Numpy reference of the browser codec. TS twin: extension/src/vision/yoloxCodec.ts.
verify_ref_codec.py (Colab) checks this file against YOLOX's own preproc, demo_postprocess and multiclass_nms."""
import numpy as np

H, W = 608, 960
STRIDES = (8, 16, 32)


def letterbox(rgba, out_h=H, out_w=W):
    """RGBA uint8 (h,w,4) -> float32 CHW BGR 0..255, bilinear resize (OpenCV INTER_LINEAR style), 114 padding bottom/right."""
    h, w = rgba.shape[:2]
    r = min(out_h / h, out_w / w)
    nw, nh = int(w * r), int(h * r)
    bgr = rgba[:, :, :3][:, :, ::-1].astype(np.float64)

    def axis(n, src):
        s = (np.arange(n) + 0.5) * (src / n) - 0.5
        fl = np.floor(s)
        return (np.clip(fl, 0, src - 1).astype(int), np.clip(fl + 1, 0, src - 1).astype(int), s - fl)

    x0, x1, fx = axis(nw, w)
    y0, y1, fy = axis(nh, h)
    top = bgr[y0][:, x0] * (1 - fx)[None, :, None] + bgr[y0][:, x1] * fx[None, :, None]
    bot = bgr[y1][:, x0] * (1 - fx)[None, :, None] + bgr[y1][:, x1] * fx[None, :, None]
    res = np.floor(top * (1 - fy)[:, None, None] + bot * fy[:, None, None] + 0.5)
    out = np.full((out_h, out_w, 3), 114.0)
    out[:nh, :nw] = res
    return out.transpose(2, 0, 1).astype(np.float32), r


def _grids(out_h, out_w):
    gs, ss = [], []
    for s in STRIDES:
        hs, ws = out_h // s, out_w // s
        xv, yv = np.meshgrid(np.arange(ws), np.arange(hs))
        gs.append(np.stack((xv, yv), 2).reshape(-1, 2))
        ss.append(np.full((hs * ws, 1), s))
    return np.concatenate(gs).astype(np.float32), np.concatenate(ss).astype(np.float32)


def nms(boxes, scores, thr):
    x1, y1, x2, y2 = boxes[:, 0], boxes[:, 1], boxes[:, 2], boxes[:, 3]
    areas = (x2 - x1 + 1) * (y2 - y1 + 1)
    order = scores.argsort()[::-1]
    keep = []
    while order.size > 0:
        i = order[0]
        keep.append(i)
        xx1 = np.maximum(x1[i], x1[order[1:]])
        yy1 = np.maximum(y1[i], y1[order[1:]])
        xx2 = np.minimum(x2[i], x2[order[1:]])
        yy2 = np.minimum(y2[i], y2[order[1:]])
        inter = np.maximum(0.0, xx2 - xx1 + 1) * np.maximum(0.0, yy2 - yy1 + 1)
        ovr = inter / (areas[i] + areas[order[1:]] - inter)
        order = order[np.where(ovr <= thr)[0] + 1]
    return keep


def multiclass_nms_class_aware(boxes, scores, nms_thr, score_thr):
    final = []
    for c in range(scores.shape[1]):
        cs = scores[:, c]
        m = cs > score_thr
        if m.sum() == 0:
            continue
        vs, vb = cs[m], boxes[m]
        keep = nms(vb, vs, nms_thr)
        if keep:
            final.append(np.concatenate([vb[keep], vs[keep, None], np.full((len(keep), 1), c)], 1))
    return np.concatenate(final, 0) if final else np.zeros((0, 6))


def decode_raw(raw, r, score_thr, nms_thr, out_h=H, out_w=W):
    """raw model output [N,15] (already sigmoided) -> [[x1,y1,x2,y2,score,cls]] in source-image pixels."""
    g, s = _grids(out_h, out_w)
    o = raw.reshape(-1, 15).astype(np.float32).copy()
    o[:, :2] = (o[:, :2] + g) * s
    o[:, 2:4] = np.exp(o[:, 2:4]) * s
    b, sc = o[:, :4], o[:, 4:5] * o[:, 5:]
    xy = np.stack([b[:, 0] - b[:, 2] / 2, b[:, 1] - b[:, 3] / 2, b[:, 0] + b[:, 2] / 2, b[:, 1] + b[:, 3] / 2], 1) / r
    return multiclass_nms_class_aware(xy, sc, nms_thr, score_thr)