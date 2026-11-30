import { describe, it, expect } from "vitest";
import golden from "./fixtures/detCodec.golden.json";
import { INPUT_H, INPUT_W, NUM_ANCHORS, NUM_FIELDS, decodeRaw, letterbox, piiMaskRects, type Detection } from "../src/vision/yoloxCodec";

describe("letterbox", () => {
  it("matches the numpy reference exactly", () => {
    const g = golden.resize;
    const { data, r } = letterbox(Uint8ClampedArray.from(g.rgba), g.w, g.h, g.outH, g.outW);
    expect(r).toBeCloseTo(g.r, 12);
    expect(Array.from(data)).toEqual(g.expected);
  });

  it("writes BGR planes", () => {
    const { data } = letterbox(Uint8ClampedArray.of(10, 20, 30, 255), 1, 1, 2, 2);
    expect(Array.from(data.slice(0, 4))).toEqual([30, 30, 30, 30]); // B
    expect(Array.from(data.slice(4, 8))).toEqual([20, 20, 20, 20]); // G
    expect(Array.from(data.slice(8, 12))).toEqual([10, 10, 10, 10]); // R
  });

  it("pads the bottom with 114 and keeps the image at the top", () => {
    const { data } = letterbox(Uint8ClampedArray.of(1, 2, 3, 255, 4, 5, 6, 255), 2, 1, 4, 2);
    expect(Array.from(data.slice(0, 2))).toEqual([3, 6]); // B plane, row 0
    expect(Array.from(data.slice(2, 8))).toEqual([114, 114, 114, 114, 114, 114]);
  });
});

describe("decodeRaw (class-aware NMS)", () => {
  const g = golden.decode;
  const raw = new Float32Array(NUM_ANCHORS * NUM_FIELDS);
  for (const h of g.hot) raw.set(h.row, h.i * NUM_FIELDS);
  const order = (a: number[], b: number[]) => a[5] - b[5] || b[4] - a[4] || a[0] - b[0];

  it("matches the numpy reference", () => {
    const got = decodeRaw(raw, INPUT_H, INPUT_W, g.r, g.scoreThr, g.nmsThr).sort(order);
    const want = [...g.expected].sort(order);
    expect(got.length).toBe(want.length);
    got.forEach((d, i) => d.forEach((v, k) => expect(Math.abs(v - want[i][k])).toBeLessThan(k === 4 ? 1e-5 : 1e-2)));
  });

  it("keeps two classes on one rectangle and drops the weaker overlap of one class", () => {
    const got = decodeRaw(raw, INPUT_H, INPUT_W, g.r, g.scoreThr, g.nmsThr);
    expect(got.filter((d) => d[5] === 3).length).toBe(3); // anchor 1000, 5000, 5100; anchor 1001 suppressed
    expect(got.filter((d) => d[5] === 9).length).toBe(2); // pii on anchor 1000 and on the stride-32 anchor
  });

  it("rejects an output tensor of the wrong size", () => {
    expect(() => decodeRaw(new Float32Array(10), INPUT_H, INPUT_W, 0.75, 0.25, 0.45)).toThrow();
  });
});

describe("piiMaskRects", () => {
  it("keeps only confident pii boxes, converts to CSS px and clips to the viewport", () => {
    const dets: Detection[] = [
      [20, 40, 120, 80, 0.9, 9],
      [0, 0, 50, 50, 0.9, 3],
      [20, 40, 120, 80, 0.1, 9],
      [-30, -10, 40, 30, 0.8, 9],
    ];
    expect(piiMaskRects(dets, 2, 1000, 800)).toEqual([
      { x: 10, y: 20, w: 50, h: 20 },
      { x: 0, y: 0, w: 20, h: 15 },
    ]);
  });
});