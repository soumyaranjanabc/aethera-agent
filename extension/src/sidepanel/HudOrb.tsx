import type { CSSProperties } from "react";

export type HudState = "idle" | "listening" | "thinking" | "acting" | "error";

const STATE_META: Record<HudState, { label: string; color: string; glow: string }> = {
  idle: { label: "Idle · Ready", color: "#58a6ff", glow: "0 0 12px #58a6ff66" },
  listening: { label: "Listening (on-device)", color: "#3fb950", glow: "0 0 18px #3fb950aa" },
  thinking: { label: "Thinking (sanitized plan)", color: "#d29922", glow: "0 0 18px #d29922aa" },
  acting: { label: "Acting locally", color: "#a371f7", glow: "0 0 18px #a371f7aa" },
  error: { label: "Blocked / Error", color: "#f85149", glow: "0 0 16px #f85149aa" },
};

export function HudOrb({ state, detail }: { state: HudState; detail?: string }) {
  const meta = STATE_META[state];
  const orbStyle: CSSProperties = {
    width: 28,
    height: 28,
    borderRadius: "50%",
    background: `radial-gradient(circle at 30% 30%, #ffffffaa, ${meta.color})`,
    boxShadow: meta.glow,
    flexShrink: 0,
    transition: "all 180ms ease",
  };

  return (
    <div
      role="status"
      aria-label={`HUD state: ${meta.label}`}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        background: "#0b1422",
        border: `1px solid ${meta.color}55`,
        borderRadius: 8,
        padding: "8px 10px",
        marginBottom: 12,
      }}
    >
      <div style={orbStyle} />
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: meta.color }}>{meta.label}</div>
        {detail && (
          <div style={{ fontSize: 11, opacity: 0.8, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {detail}
          </div>
        )}
      </div>
    </div>
  );
}
