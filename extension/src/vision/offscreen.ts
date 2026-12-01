/** Runs inside offscreen.html (after ort.webgpu.min.js). Receives a screenshot or text batch, returns detections. No network. */
import { INPUT_H, INPUT_W, decodeRaw, letterbox } from "./yoloxCodec";
import type { BenchReply, BenchRow, EP, NameModelReply, VisionReply } from "./messages";
import { decodeNameLogits, prepareNameInputs } from "../sanitizer/nameCodec";
import { K } from "../sanitizer/nameFeatures";
import type { PIIMatch } from "../sanitizer/detector";

declare const ort: any;

ort.env.wasm.wasmPaths = chrome.runtime.getURL("ort/");
ort.env.wasm.numThreads = 1; // threads need SharedArrayBuffer and blob workers; the extension CSP forbids both
ort.env.wasm.proxy = false;

const MODEL: Record<EP, string> = { webgpu: "models/aethera_det_fp16.onnx", wasm: "models/aethera_det.onnx" };
const NAME_MODEL_PATH = "models/name_net.onnx";
const SCORE_THR = 0.25;
const NMS_THR = 0.45;
const NAME_THR = 0.5;
const round = (n: number) => Math.round(n * 10) / 10;

interface Loaded { ep: EP; session: any; loadMs: number }
let cached: Loaded | null = null;
let cachedName: Loaded | null = null;

async function gpuUsable(): Promise<boolean> {
  try {
    const gpu = (navigator as any).gpu;
    return !!gpu && !!(await gpu.requestAdapter());
  } catch {
    return false;
  }
}

async function load(ep: EP): Promise<Loaded> {
  const r = await fetch(chrome.runtime.getURL(MODEL[ep]));
  if (!r.ok) throw new Error(`model file missing: ${MODEL[ep]} (copy ml/models/*.onnx and rebuild)`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  const t0 = performance.now();
  const session = await ort.InferenceSession.create(bytes, { executionProviders: [ep], graphOptimizationLevel: "all" });
  return { ep, session, loadMs: performance.now() - t0 };
}

async function loadNameModel(): Promise<Loaded> {
  if (cachedName) return cachedName;
  const r = await fetch(chrome.runtime.getURL(NAME_MODEL_PATH));
  if (!r.ok) throw new Error(`name model missing: ${NAME_MODEL_PATH} (copy ml/models/name_net.onnx and rebuild)`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  const t0 = performance.now();
  const session = await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
  cachedName = { ep: "wasm", session, loadMs: performance.now() - t0 };
  return cachedName;
}

async function getLoaded(): Promise<Loaded> {
  if (cached) return cached;
  const errors: string[] = [];
  for (const ep of ((await gpuUsable()) ? ["webgpu", "wasm"] : ["wasm"]) as EP[]) {
    try {
      cached = await load(ep);
      return cached;
    } catch (e) {
      errors.push(`${ep}: ${(e as Error).message}`);
    }
  }
  throw new Error(errors.join(" | "));
}

async function toRgba(dataUrl: string) {
  const bmp = await createImageBitmap(await (await fetch(dataUrl)).blob());
  try {
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(bmp, 0, 0);
    return { rgba: g.getImageData(0, 0, bmp.width, bmp.height).data, w: bmp.width, h: bmp.height };
  } finally {
    bmp.close();
  }
}

async function runOnce(l: Loaded, tensor: any) {
  const t = performance.now();
  const out = await l.session.run({ [l.session.inputNames[0]]: tensor });
  return { raw: out[l.session.outputNames[0]].data as Float32Array, ms: performance.now() - t };
}

async function detect(dataUrl: string): Promise<VisionReply> {
  const t0 = performance.now();
  const img = await toRgba(dataUrl);
  const { data, r } = letterbox(img.rgba, img.w, img.h);
  const tensor = new ort.Tensor("float32", data, [1, 3, INPUT_H, INPUT_W]);
  let l = await getLoaded();
  let run;
  try {
    run = await runOnce(l, tensor);
  } catch (e) {
    if (l.ep === "wasm") throw e;
    console.warn("[AETHERA] WebGPU run failed, falling back to WASM", e);
    try { l.session.release?.(); } catch { /* ignore */ }
    cached = await load("wasm");
    l = cached;
    run = await runOnce(l, tensor);
  }
  const dets = decodeRaw(run.raw, INPUT_H, INPUT_W, r, SCORE_THR, NMS_THR).slice(0, 300);
  return { ok: true, dets, imgW: img.w, imgH: img.h, ep: l.ep, loadMs: round(l.loadMs), inferMs: round(run.ms), totalMs: round(performance.now() - t0) };
}

async function detectNames(strings: string[]): Promise<NameModelReply> {
  const t0 = performance.now();
  const l = await loadNameModel();
  const spans: Record<string, PIIMatch[]> = {};
  let inferMs = 0;
  for (const s of strings) {
    const prep = prepareNameInputs(s);
    if (!prep) {
      spans[s] = [];
      continue;
    }
    const idsTensor = new ort.Tensor("int64", prep.ids, [1, prep.T, K]);
    const shapesTensor = new ort.Tensor("int64", prep.shapes, [1, prep.T]);
    const ti = performance.now();
    const out = await l.session.run({ ids: idsTensor, shapes: shapesTensor });
    inferMs += performance.now() - ti;
    const logits = out[l.session.outputNames[0]].data as Float32Array;
    spans[s] = decodeNameLogits(prep.tokens, logits, NAME_THR);
  }
  return {
    ok: true,
    spans,
    loadMs: round(l.loadMs),
    inferMs: round(inferMs),
    totalMs: round(performance.now() - t0),
  };
}

async function bench(dataUrl: string, runs = 10): Promise<BenchReply> {
  const img = await toRgba(dataUrl);
  const t0 = performance.now();
  const { data } = letterbox(img.rgba, img.w, img.h);
  const preMs = round(performance.now() - t0);
  const tensor = new ort.Tensor("float32", data, [1, 3, INPUT_H, INPUT_W]);
  const gpu = await gpuUsable();
  const rows: BenchRow[] = [];
  for (const ep of (gpu ? ["webgpu", "wasm"] : ["wasm"]) as EP[]) {
    try {
      const l = cached && cached.ep === ep ? cached : await load(ep);
      const first = await runOnce(l, tensor); // includes warm-up / shader compilation
      const times: number[] = [];
      for (let i = 0; i < runs; i++) times.push((await runOnce(l, tensor)).ms);
      times.sort((a, b) => a - b);
      rows.push({ model: "yolox", ep, ok: true, loadMs: round(l.loadMs), firstMs: round(first.ms), medianMs: round(times[runs >> 1]), minMs: round(times[0]) });
      if (l !== cached) { try { l.session.release?.(); } catch { /* ignore */ } }
    } catch (e) {
      rows.push({ model: "yolox", ep, ok: false, error: (e as Error).message });
    }
  }
  // Benchmark name_net.onnx on a representative non-interactive text snippet when present
  try {
    const nl = await loadNameModel();
    const prep = prepareNameInputs("Please forward telemetry log to Meera Nair before noon");
    if (prep) {
      const idsTensor = new ort.Tensor("int64", prep.ids, [1, prep.T, K]);
      const shapesTensor = new ort.Tensor("int64", prep.shapes, [1, prep.T]);
      const tFirst = performance.now();
      await nl.session.run({ ids: idsTensor, shapes: shapesTensor });
      const firstMs = performance.now() - tFirst;
      const times: number[] = [];
      for (let i = 0; i < runs; i++) {
        const ti = performance.now();
        await nl.session.run({ ids: idsTensor, shapes: shapesTensor });
        times.push(performance.now() - ti);
      }
      times.sort((a, b) => a - b);
      rows.push({
        model: "name_net",
        ep: "wasm",
        ok: true,
        loadMs: round(nl.loadMs),
        firstMs: round(firstMs),
        medianMs: round(times[runs >> 1]),
        minMs: round(times[0]),
      });
    }
  } catch (e) {
    rows.push({ model: "name_net", ep: "wasm", ok: false, error: (e as Error).message });
  }
  return { ok: true, rows, gpu, imgW: img.w, imgH: img.h, preMs };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== "offscreen") return; // not for us: do not hold the channel open
  let job: Promise<unknown> | null = null;
  if (msg.type === "VISION_DETECT") job = detect(msg.dataUrl);
  else if (msg.type === "NAME_DETECT") job = detectNames(msg.strings ?? []);
  else if (msg.type === "VISION_BENCH") job = bench(msg.dataUrl, msg.runs);
  if (!job) return;
  job.then(sendResponse).catch((e) => sendResponse({ ok: false, error: (e as Error)?.message ?? String(e) }));
  return true;
});
