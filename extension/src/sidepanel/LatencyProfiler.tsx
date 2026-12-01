export interface TurnMetrics {
  snapshotMs: number;
  nameModelMs: number;
  visionMs: number;
  plannerMs: number;
  execMs: number;
  totalMs: number;
  source: string;
}

export function LatencyProfiler({ metrics }: { metrics: TurnMetrics | null }) {
  if (!metrics) return null;
  const rows: [string, string][] = [
    ["DOM Snapshot", `${metrics.snapshotMs} ms`],
    ["Name Model", metrics.nameModelMs ? `${metrics.nameModelMs} ms` : "off"],
    ["Vision Model", metrics.visionMs ? `${metrics.visionMs} ms` : "n/a"],
    [`Planner (${metrics.source})`, `${metrics.plannerMs} ms`],
    ["Action Exec", `${metrics.execMs} ms`],
    ["Total Turn", `${metrics.totalMs} ms`],
  ];

  return (
    <div style={{ background: "#0b1422", border: "1px solid #234", borderRadius: 8, padding: 8, marginBottom: 12, fontSize: 11 }}>
      <div style={{ fontWeight: 600, marginBottom: 4, opacity: 0.9 }}>Latency Profiler</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "2px 12px" }}>
        {rows.map(([k, v]) => (
          <div key={k} style={{ display: "contents" }}>
            <span style={{ opacity: 0.75 }}>{k}</span>
            <span style={{ fontFamily: "monospace" }}>{v}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
