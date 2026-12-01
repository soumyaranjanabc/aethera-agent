import { describe, it, expect, beforeEach } from "vitest";
import { collectSnapshot } from "../src/sanitizer/domSanitizer";
import { clearNameCache, setNameSpans, withRecording } from "../src/sanitizer/nameCache";
import { decodeNameLogits, prepareNameInputs } from "../src/sanitizer/nameCodec";
import { K } from "../src/sanitizer/nameFeatures";

const RECT = { left: 10, top: 10, width: 120, height: 24, right: 130, bottom: 34, x: 10, y: 10 };

beforeEach(() => {
  clearNameCache();
  document.body.innerHTML = "";
  document.title = "";
  (Element.prototype as any).getBoundingClientRect = () => RECT;
  (Range.prototype as any).getClientRects = () => [RECT];
  (Range.prototype as any).getBoundingClientRect = () => RECT;
});

describe("nameCodec & interactive label suppression (Phase 7b)", () => {
  it("prepares int64 tensors and decodes NAME logits", () => {
    const prep = prepareNameInputs("Assigned to Priya Menon today");
    expect(prep).not.toBeNull();
    expect(prep!.T).toBe(5);
    expect(prep!.ids.length).toBe(5 * K);
    expect(prep!.shapes.length).toBe(5);

    // Token indices 2 ("Priya") and 3 ("Menon") get positive NAME logits
    const logits = new Float32Array([
      2, -2,
      2, -2,
      -3, 3,
      -3, 3,
      2, -2,
    ]);
    const spans = decodeNameLogits(prep!.tokens, logits, 0.5);
    expect(spans.length).toBe(1);
    expect("Assigned to Priya Menon today".slice(spans[0].start, spans[0].end)).toBe("Priya Menon");
  });

  it("never records or applies the name model on button, link, tab, or input labels", () => {
    document.body.innerHTML = `
      <button>Open Telemetry</button>
      <a href="/logs">Telemetry Link</a>
      <div role="tab">Bus Status</div>
      <input aria-label="Search Telemetry" type="text" />
      <p>Forward log to Meera Nair</p>
    `;

    const { strings } = withRecording(() => collectSnapshot());
    expect(strings.some((s) => s.includes("Meera Nair"))).toBe(true);
    expect(strings.some((s) => s.includes("Open Telemetry"))).toBe(false);
    expect(strings.some((s) => s.includes("Telemetry Link"))).toBe(false);
    expect(strings.some((s) => s.includes("Bus Status"))).toBe(false);
    expect(strings.some((s) => s.includes("Search Telemetry"))).toBe(false);

    // Even if someone forces a span into the cache for an interactive label, it must NOT alter the label
    setNameSpans("Open Telemetry", [{ type: "NAME", start: 0, end: 14, confidence: 0.9 }]);
    setNameSpans("Forward log to Meera Nair", [{ type: "NAME", start: 15, end: 25, confidence: 0.9 }]);

    const snap = collectSnapshot();
    const btnNode = snap.nodes.find((n) => n.tag === "button");
    expect(btnNode?.text).toBe("Open Telemetry");
    expect(JSON.stringify(snap)).not.toContain("Meera Nair");
  });
});
