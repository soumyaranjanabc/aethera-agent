/** TypeScript twin of ml/det/ref_codec.py. tests/fixtures/detCodec.golden.json keeps the two identical. */
import type { Rect } from "../shared/types";

export const INPUT_H = 608;
export const INPUT_W = 960;
export const NUM_CLASSES = 10;
export const NUM_FIELDS = 5 + NUM_CLASSES;
export const PII_CLASS = 9;
export const STRIDES = [8, 16, 32] as const;

/** [x1, y1, x2, y2, score, classIndex] in source-image pixels. */
export type Detection = [number, number, number, number, number, number];

const anchorCount = (h: number, w: number) =>
  STRIDES.reduce((n, s) => n + Math.floor(h / s) * Math.floor(w / s), 0);
export const NUM_ANCHORS = anchorCount(INPUT_H, INPUT_W); // 11970

/** RGBA -> float32 CHW BGR 0..255, bilinear resize, 114 padding at the bottom/right (YOLOX preproc). */
export function letterbox(rgba: ArrayLike<number>, w: number, h: number, outH = INPUT_H, outW = INPUT_W) {
  const r = Math.min(outH / h, outW / w);
  const nw = Math.trunc(w * r);
  const nh = Math.trunc(h * r);
  const plane = outH * outW;
  const data = new Float32Array(3 * plane).fill(114);

  const axis = (n: number, src: number) => {
    const i0 = new Int32Array(n), i1 = new Int32Array(n), f = new Float64Array(n);
    const scale = src / n;
    for (let i = 0; i < n; i++) {
      const s = (i + 0.5) * scale - 0.5;
      const fl = Math.floor(s);
      i0[i] = Math.min(Math.max(fl, 0), src - 1);
      i1[i] = Math.min(Math.max(fl + 1, 0), src - 1);
      f[i] = s - fl;
    }
    return { i0, i1, f };
  };
  const X = axis(nw, w), Y = axis(nh, h);

  for (let y = 0; y < nh; y++) {
    const ra = Y.i0[y] * w, rb = Y.i1[y] * w, fy = Y.f[y];
    for (let x = 0; x < nw; x++) {
      const fx = X.f[x];
      const a = (ra + X.i0[x]) * 4, b = (ra + X.i1[x]) * 4, c = (rb + X.i0[x]) * 4, d = (rb + X.i1[x]) * 4;
      for (let ch = 0; ch < 3; ch++) {
        const o = 2 - ch; // plane 0 = B (RGBA offset 2), plane 2 = R (offset 0)
        const top = rgba[a + o] * (1 - fx) + rgba[b + o] * fx;
        const bot = rgba[c + o] * (1 - fx) + rgba[d + o] * fx;
        data[ch * plane + y * outW + x] = Math.floor(top * (1 - fy) + bot * fy + 0.5);
      }
    }
  }
  return { data, r };
}

interface Cand { x1: number; y1: number; x2: number; y2: number; score: number }

/** Same arithmetic as YOLOX's numpy nms (including the +1 pixel convention). */
function nms(sorted: Cand[], thr: number): Cand[] {
  const area = (b: Cand) => (b.x2 - b.x1 + 1) * (b.y2 - b.y1 + 1);
  const dead = new Uint8Array(sorted.length);
  const keep: Cand[] = [];
  for (let i = 0; i < sorted.length; i++) {
    if (dead[i]) continue;
    const a = sorted[i];
    keep.push(a);
    const aa = area(a);
    for (let j = i + 1; j < sorted.length; j++) {
      if (dead[j]) continue;
      const b = sorted[j];
      const w = Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) + 1);
      const h = Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) + 1);
      const inter = w * h;
      if (inter / (aa + area(b) - inter) > thr) dead[j] = 1;
    }
  }
  return keep;
}

/**
 * Raw model output [anchors * 15] (box offsets, objectness, class scores; sigmoid already applied) ->
 * class-aware detections in source-image pixels (r = letterbox ratio).
 * maxPerClass bounds the O(n^2) NMS so a hostile page cannot stall inference (YOLOX has no such cap).
 */
export function decodeRaw(
  raw: ArrayLike<number>, outH: number, outW: number, r: number,
  scoreThr: number, nmsThr: number, maxPerClass = 1000
): Detection[] {
  const total = anchorCount(outH, outW);
  if (raw.length !== total * NUM_FIELDS) {
    throw new Error(`unexpected model output size ${raw.length}, expected ${total * NUM_FIELDS}`);
  }
  const per: Cand[][] = Array.from({ length: NUM_CLASSES }, () => []);
  let a = 0;
  for (const s of STRIDES) {
    const hs = Math.floor(outH / s), ws = Math.floor(outW / s);
    for (let gy = 0; gy < hs; gy++) {
      for (let gx = 0; gx < ws; gx++, a++) {
        const o = a * NUM_FIELDS;
        const obj = raw[o + 4];
        if (!(obj > scoreThr)) continue; // class scores are <= 1, so obj * cls cannot pass either
        const cx = (raw[o] + gx) * s, cy = (raw[o + 1] + gy) * s;
        const w = Math.exp(raw[o + 2]) * s, h = Math.exp(raw[o + 3]) * s;
        for (let c = 0; c < NUM_CLASSES; c++) {
          const sc = obj * raw[o + 5 + c];
          if (sc > scoreThr) {
            per[c].push({ x1: (cx - w / 2) / r, y1: (cy - h / 2) / r, x2: (cx + w / 2) / r, y2: (cy + h / 2) / r, score: sc });
          }
        }
      }
    }
  }
  const out: Detection[] = [];
  per.forEach((cands, c) => {
    if (!cands.length) return;
    cands.sort((p, q) => q.score - p.score);
    for (const k of nms(cands.slice(0, maxPerClass), nmsThr)) out.push([k.x1, k.y1, k.x2, k.y2, k.score, c]);
  });
  return out;
}

/** Confident `pii` detections -> viewport CSS-pixel rectangles (scale = screenshot width / viewport width). */
export function piiMaskRects(dets: Detection[], scale: number, vw: number, vh: number, thr = 0.25): Rect[] {
  const out: Rect[] = [];
  for (const [x1, y1, x2, y2, score, cls] of dets) {
    if (cls !== PII_CLASS || score < thr) continue;
    const a = Math.max(0, x1 / scale), b = Math.max(0, y1 / scale);
    const c = Math.min(vw, x2 / scale), d = Math.min(vh, y2 / scale);
    if (c - a >= 1 && d - b >= 1) out.push({ x: a, y: b, w: c - a, h: d - b });
  }
  return out;
}