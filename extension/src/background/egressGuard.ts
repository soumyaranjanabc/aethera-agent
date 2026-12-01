import type { PlannerRequestPayload } from "./payloadBuilder";

export interface EgressOptions {
  plannerUrl: string;
  apiKey: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface EgressSuccess {
  ok: true;
  data: unknown;
  rttMs: number;
}

export interface EgressFailure {
  ok: false;
  error: string;
  status?: number;
  networkError?: boolean;
}

const IMAGE_DATA_RE = /data:image\//i;
const FORBIDDEN_KEYS = new Set(["imageDataUrl", "screenshot", "rawHtml", "maskRects"]);

export function validatePlannerOrigin(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  const isLoopback = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  if (parsed.protocol !== "https:" && !(isLoopback && parsed.protocol === "http:")) {
    throw new Error(`Blocked insecure egress URL (${parsed.protocol}//${parsed.host}); HTTPS required outside localhost`);
  }
  return parsed;
}

function containsForbiddenFields(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(containsForbiddenFields);
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(k)) return true;
    if (typeof v === "string" && IMAGE_DATA_RE.test(v)) return true;
    if (containsForbiddenFields(v)) return true;
  }
  return false;
}

/**
 * Single outbound network module for the entire extension.
 * Guarantees:
 * - Only contacts the configured planner origin's /plan endpoint.
 * - Rejects non-HTTPS endpoints (except localhost/127.0.0.1).
 * - Blocks payloads containing screenshots, imageDataUrl, maskRects, or data:image/.
 */
export async function postPlannerJson(
  payload: PlannerRequestPayload,
  opts: EgressOptions
): Promise<EgressSuccess | EgressFailure> {
  let target: URL;
  try {
    const base = validatePlannerOrigin(opts.plannerUrl);
    target = new URL("/plan", base.origin);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }

  if (containsForbiddenFields(payload)) {
    return { ok: false, error: "Egress guard blocked payload containing forbidden visual/raw fields" };
  }

  const body = JSON.stringify(payload);
  if (IMAGE_DATA_RE.test(body)) {
    return { ok: false, error: "Egress guard blocked serialized data:image/ payload" };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15000);
  const t0 = performance.now();

  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (opts.apiKey.trim()) headers["X-API-Key"] = opts.apiKey.trim();

    const reqInit: RequestInit = {
      method: "POST",
      headers,
      body,
      signal: controller.signal,
    };
    const resp = opts.fetchImpl ? await opts.fetchImpl(target.toString(), reqInit) : await fetch(target.toString(), reqInit);
    const rttMs = Math.round(performance.now() - t0);
    if (!resp.ok) {
      return { ok: false, status: resp.status, error: `Planner HTTP ${resp.status}` };
    }
    const data = await resp.json();
    return { ok: true, data, rttMs };
  } catch (e) {
    const msg = (e as Error).name === "AbortError" ? "Planner request timed out" : (e as Error).message;
    return { ok: false, error: msg, networkError: true };
  } finally {
    clearTimeout(timeout);
  }
}
