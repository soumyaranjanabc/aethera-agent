import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import type { BenchReply } from "../vision/messages";

const box: CSSProperties = { background: "#0f1b2d", border: "1px solid #1f6feb55", borderRadius: 8, padding: 10, marginBottom: 12 };
const btn: CSSProperties = { background: "#1f6feb", color: "#fff", border: 0, borderRadius: 6, padding: "6px 12px", cursor: "pointer" };

export function VisionPanel() {
  const [on, setOn] = useState(true);
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState("");

  useEffect(() => {
    chrome.storage.local.get("visionEnabled").then((r) => setOn(r.visionEnabled !== false));
  }, []);

  const toggle = (v: boolean) => {
    setOn(v);
    void chrome.storage.local.set({ visionEnabled: v });
  };

  const bench = async () => {
    setBusy(true);
    setOut("Running... the first WebGPU run compiles shaders and can take a few seconds.");
    try {
      const r: BenchReply = await chrome.runtime.sendMessage({ type: "VISION_BENCH" });
      if (!r?.ok) {
        setOut(`FAIL ${r?.error ?? "no reply"}`);
        return;
      }
      const lines = r.rows.map((x) =>
        x.ok
          ? `${x.ep.padEnd(6)} load ${x.loadMs} ms | 1st run ${x.firstMs} ms | median ${x.medianMs} ms | min ${x.minMs} ms`
          : `${x.ep.padEnd(6)} FAILED: ${x.error}`
      );
      setOut([`WebGPU adapter: ${r.gpu ? "yes" : "no"} | image ${r.imgW}x${r.imgH} | preprocess ${r.preMs} ms`, ...lines].join("\n"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={box}>
      <div style={{ marginBottom: 6 }}>Vision (on-device detector)</div>
      <label style={{ fontSize: 13, display: "block", marginBottom: 8 }}>
        <input type="checkbox" checked={on} onChange={(e) => toggle(e.target.checked)} /> Add model-detected PII boxes to the mask
      </label>
      <button style={btn} onClick={bench} disabled={busy}>{busy ? "Working..." : "Run vision benchmark"}</button>
      {out && <pre style={{ margin: "8px 0 0", fontSize: 11, whiteSpace: "pre-wrap" }}>{out}</pre>}
    </div>
  );
}