import type { Detection } from "./yoloxCodec";
import type { PIIMatch } from "../sanitizer/detector";

export type EP = "webgpu" | "wasm";

export type VisionReply =
  | { ok: true; dets: Detection[]; imgW: number; imgH: number; ep: EP; loadMs: number; inferMs: number; totalMs: number }
  | { ok: false; error: string };

export type NameModelReply =
  | { ok: true; spans: Record<string, PIIMatch[]>; loadMs: number; inferMs: number; totalMs: number }
  | { ok: false; error: string };

export type BenchRow = {
  model?: "yolox" | "name_net";
  ep: EP;
  ok: boolean;
  loadMs?: number;
  firstMs?: number;
  medianMs?: number;
  minMs?: number;
  error?: string;
};

export type BenchReply =
  | { ok: true; rows: BenchRow[]; gpu: boolean; imgW: number; imgH: number; preMs: number }
  | { ok: false; error: string };
