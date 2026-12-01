import { describe, it, expect, vi } from "vitest";
import { buildPlannerPayload } from "../src/background/payloadBuilder";
import { isOriginAllowed } from "../src/background/domainPolicy";
import { DEFAULT_PLANNER_CONFIG, planWithPolicy } from "../src/background/plannerClient";
import { assessActionRisk } from "../src/shared/riskPolicy";
import type { SanitizedSnapshot } from "../src/shared/types";

function makeSnapshot(overrides: Partial<SanitizedSnapshot> = {}): SanitizedSnapshot {
  return {
    page: { origin: "http://localhost:4173", path: "/index.html", title: "ISRO Mock" },
    viewport: { w: 1280, h: 800, dpr: 1 },
    nodes: [
      {
        id: 1,
        tag: "button",
        role: "button",
        text: "Telemetry",
        rect: { x: 10, y: 10, w: 100, h: 32 },
        interactive: true,
        sensitive: false,
        redactions: 0,
      },
      {
        id: 2,
        tag: "input",
        role: "textbox",
        inputType: "password",
        text: "Operator Passcode",
        rect: { x: 10, y: 80, w: 180, h: 32 },
        interactive: true,
        sensitive: true,
        redactions: 0,
      },
    ],
    maskRects: [{ x: 10, y: 80, w: 180, h: 32 }],
    stats: { nodes: 2, redactedSpans: 0, maskedRegions: 1, byType: {}, nodesTruncated: false, complete: true },
    ...overrides,
  };
}

describe("Phase 8b plannerClient, payloadBuilder, domainPolicy, riskPolicy", () => {
  it("payloadBuilder strips maskRects/pixels and redacts PII in instruction and nodes", () => {
    const snap = makeSnapshot();
    (snap as any).imageDataUrl = "data:image/png;base64,SECRET_PIXELS";
    const payload = buildPlannerPayload("email ravi.kumar@isro.gov.in and click Telemetry", snap);
    const serialized = JSON.stringify(payload);

    expect(serialized).not.toContain("ravi.kumar@isro.gov.in");
    expect(serialized).toContain("[EMAIL]");
    expect(serialized).not.toContain("SECRET_PIXELS");
    expect(serialized).not.toContain("maskRects");
    expect(serialized).not.toContain("imageDataUrl");
  });

  it("domainPolicy enforces allowlisted origins and allowAllSites for HTTP/HTTPS only", () => {
    expect(isOriginAllowed("http://localhost:4173")).toBe(true);
    expect(isOriginAllowed("http://127.0.0.1:8080")).toBe(true);
    expect(isOriginAllowed("https://evil.example.com")).toBe(false);
    expect(isOriginAllowed("https://portal.isro.gov.in", [], true)).toBe(true);
    expect(isOriginAllowed("chrome://settings", [], true)).toBe(false);
    expect(isOriginAllowed("file:///etc/passwd", ["*"], true)).toBe(false);
  });

  it("supports summarize requests locally without network calls", async () => {
    const res = await planWithPolicy("summarize this page", makeSnapshot(), [], DEFAULT_PLANNER_CONFIG);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.actions).toEqual([]);
      expect(res.done).toBe(true);
      expect(res.summary).toContain("ISRO Mock");
      expect(res.summary).toContain("Telemetry");
    }
  });

  it("riskPolicy flags submit, delete, export, and password-touching actions", () => {
    const snap = makeSnapshot();
    expect(assessActionRisk({ type: "CLICK_TARGET", target: "Telemetry" }, snap).risky).toBe(false);
    expect(assessActionRisk({ type: "CLICK_TARGET", target: "Export CSV" }, snap).risky).toBe(true);
    expect(assessActionRisk({ type: "CLICK_TARGET", target: "Delete record" }, snap).risky).toBe(true);
    expect(assessActionRisk({ type: "TYPE_INTO", target: "Operator Passcode", text: "1234" }, snap).risky).toBe(true);
    expect(assessActionRisk({ type: "CLICK", x: 50, y: 90 }, snap).risky).toBe(true);
  });

  it("blocks unlisted domains before making any network call", async () => {
    const fetchSpy = vi.fn();
    const res = await planWithPolicy(
      "open telemetry",
      makeSnapshot({ page: { origin: "https://unlisted.example", path: "/", title: "Test" } }),
      [],
      { ...DEFAULT_PLANNER_CONFIG, mode: "backend" },
      fetchSpy as unknown as typeof fetch
    );
    expect(res.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("falls back to local planner when backend is unreachable", async () => {
    const failingFetch = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));
    const res = await planWithPolicy(
      "open telemetry then search for bus",
      makeSnapshot(),
      [],
      { ...DEFAULT_PLANNER_CONFIG, mode: "backend", fallbackToLocal: true },
      failingFetch as unknown as typeof fetch
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.source).toBe("local-fallback");
      expect(res.actions.map((a) => a.type)).toEqual(["CLICK_TARGET", "TYPE_INTO"]);
    }
  });
});
