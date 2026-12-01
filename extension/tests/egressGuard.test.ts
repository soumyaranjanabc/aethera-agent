import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import manifest from "../public/manifest.json";
import { postPlannerJson, validatePlannerOrigin } from "../src/background/egressGuard";
import { buildPlannerPayload } from "../src/background/payloadBuilder";
import type { SanitizedSnapshot } from "../src/shared/types";

function walkTs(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTs(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const SNAP: SanitizedSnapshot = {
  page: { origin: "http://localhost:4173", path: "/index.html", title: "ISRO Mock" },
  viewport: { w: 1280, h: 800, dpr: 1 },
  nodes: [],
  maskRects: [],
  stats: { nodes: 0, redactedSpans: 0, maskedRegions: 0, byType: {}, nodesTruncated: false, complete: true },
};

describe("Phase 9 egress guard & CSP hardening", () => {
  it("only egressGuard.ts calls fetch for external HTTP requests and no XHR/WebSocket/sendBeacon exists", () => {
    const srcDir = path.resolve(__dirname, "../src");
    const files = walkTs(srcDir);
    const callers: string[] = [];
    for (const f of files) {
      const rel = path.relative(srcDir, f).replace(/\\/g, "/");
      const text = fs.readFileSync(f, "utf8");
      if (rel !== "background/egressGuard.ts") {
        expect(text).not.toMatch(/\b(XMLHttpRequest|WebSocket|sendBeacon)\b/);
        // Non-egress files may only fetch internal extension URLs (chrome.runtime.getURL) or in-memory dataUrls
        for (const m of text.matchAll(/\bfetch\s*\(\s*([^)]+)\)/g)) {
          const arg = m[1];
          expect(arg).toMatch(/chrome\.runtime\.getURL|dataUrl/);
        }
      }
      if (/\bfetch\s*\(/.test(text)) callers.push(rel);
    }
    expect(callers).toContain("background/egressGuard.ts");
  });

  it("manifest enforces restrictive connect-src CSP and drops unused scripting permission", () => {
    const csp = manifest.content_security_policy.extension_pages;
    expect(csp).toContain("connect-src 'self' http://127.0.0.1:8000 http://localhost:8000");
    expect(manifest.permissions).not.toContain("scripting");
  });

  it("rejects non-HTTPS non-localhost planner URLs and contacts only /plan", async () => {
    expect(() => validatePlannerOrigin("http://evil.example.com")).toThrow();
    expect(() => validatePlannerOrigin("https://planner.aethera.example")).not.toThrow();

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ actions: [] }),
    });
    const payload = buildPlannerPayload("open telemetry", SNAP);
    const res = await postPlannerJson(payload, {
      plannerUrl: "http://127.0.0.1:8000/some/other/path?leak=1",
      apiKey: "test-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(res.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("http://127.0.0.1:8000/plan");
  });

  it("blocks any payload containing raw screenshots or maskRects", async () => {
    const fetchMock = vi.fn();
    const payload = buildPlannerPayload("open telemetry", SNAP) as any;
    payload.imageDataUrl = "data:image/png;base64,AAAA";
    const res = await postPlannerJson(payload, {
      plannerUrl: "http://127.0.0.1:8000",
      apiKey: "k",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(res.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
