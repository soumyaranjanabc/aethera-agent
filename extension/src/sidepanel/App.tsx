import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { Action, ActionResult, PlanStepReply, PreviewResult } from "../shared/types";
import { DEFAULT_ALLOWED_ORIGINS } from "../background/domainPolicy";
import { HudOrb, type HudState } from "./HudOrb";
import { LatencyProfiler, type TurnMetrics } from "./LatencyProfiler";
import { VisionPanel } from "./VisionPanel";
import { matchWakeWord } from "../voice/wakeWord";
import { requestMicPermission, transcribeOnce } from "../voice/sttEngine";
import { speakLocal } from "../voice/ttsEngine";

const SAMPLE: Action = { type: "CLICK", x: 200, y: 200 };
const MAX_AGENT_TURNS = 6;

const box: CSSProperties = {
  background: "#0f1b2d",
  border: "1px solid #1f6feb55",
  borderRadius: 8,
  padding: 10,
  marginBottom: 12,
};
const btn: CSSProperties = {
  background: "#1f6feb",
  color: "#fff",
  border: 0,
  borderRadius: 6,
  padding: "6px 12px",
  cursor: "pointer",
  marginRight: 6,
};
const inputCss: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  background: "#07101c",
  color: "#9ef",
  border: "1px solid #234",
  padding: 6,
  borderRadius: 6,
  fontSize: 12,
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type ConfirmChoice = "approve" | "manual-resume" | "cancel";

interface PendingConfirm {
  action: Action;
  reason: string;
}

function actionTargetLabel(a: Action): string | undefined {
  if ("target" in a) return a.target;
  return undefined;
}

export function App() {
  const [json, setJson] = useState(JSON.stringify(SAMPLE, null, 2));
  const [cmd, setCmd] = useState("");
  const [log, setLog] = useState<string[]>([]);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [answerSummary, setAnswerSummary] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [hudState, setHudState] = useState<HudState>("idle");
  const [hudDetail, setHudDetail] = useState("Ready");
  const [metrics, setMetrics] = useState<TurnMetrics | null>(null);

  // Planner configuration (stored locally in chrome.storage.local, never hardcoded)
  const [plannerMode, setPlannerMode] = useState<"local" | "backend">("local");
  const [plannerUrl, setPlannerUrl] = useState("http://127.0.0.1:8000");
  const [apiKey, setApiKey] = useState("");
  const [allowedOriginsText, setAllowedOriginsText] = useState(DEFAULT_ALLOWED_ORIGINS.join(", "));
  const [allowAllSites, setAllowAllSites] = useState(false);
  const [fallbackToLocal, setFallbackToLocal] = useState(true);

  // Voice settings (non-private fallback OFF by default)
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [allowWebSpeech, setAllowWebSpeech] = useState(false);
  const [needsMicGrant, setNeedsMicGrant] = useState(false);
  const [micTabStatus, setMicTabStatus] = useState<string | null>(null);

  // Human confirmation gate for risky actions / manual sign-in pause
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const confirmResolver = useRef<((choice: ConfirmChoice) => void) | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("grantMic") === "1") {
      setMicTabStatus("Requesting microphone permission from Chrome...");
      void requestMicPermission().then((r) => {
        setMicTabStatus(
          r.ok
            ? "Microphone permission granted! You can close this tab and use Voice in the side panel."
            : `Microphone request failed: ${r.error ?? "denied"}`
        );
      });
    }
  }, []);

  useEffect(() => {
    chrome.storage.local.get(["plannerConfig", "voiceSettings"]).then((r) => {
      if (r.plannerConfig) {
        setPlannerMode(r.plannerConfig.mode === "backend" ? "backend" : "local");
        if (r.plannerConfig.plannerUrl) setPlannerUrl(r.plannerConfig.plannerUrl);
        if (r.plannerConfig.apiKey) setApiKey(r.plannerConfig.apiKey);
        if (Array.isArray(r.plannerConfig.allowedOrigins)) {
          setAllowedOriginsText(r.plannerConfig.allowedOrigins.join(", "));
        }
        if (typeof r.plannerConfig.allowAllSites === "boolean") {
          setAllowAllSites(r.plannerConfig.allowAllSites);
        }
        if (typeof r.plannerConfig.fallbackToLocal === "boolean") {
          setFallbackToLocal(r.plannerConfig.fallbackToLocal);
        }
      }
      if (r.voiceSettings) {
        setTtsEnabled(Boolean(r.voiceSettings.ttsEnabled));
        setAllowWebSpeech(Boolean(r.voiceSettings.allowWebSpeech));
      }
    });
  }, []);

  const savePlannerConfig = (
    patch: Partial<{
      mode: "local" | "backend";
      plannerUrl: string;
      apiKey: string;
      allowedOriginsText: string;
      allowAllSites: boolean;
      fallbackToLocal: boolean;
    }>
  ) => {
    const nextMode = patch.mode ?? plannerMode;
    const nextUrl = patch.plannerUrl ?? plannerUrl;
    const nextKey = patch.apiKey ?? apiKey;
    const nextOriginsText = patch.allowedOriginsText ?? allowedOriginsText;
    const nextAllowAll = patch.allowAllSites ?? allowAllSites;
    const nextFallback = patch.fallbackToLocal ?? fallbackToLocal;
    setPlannerMode(nextMode);
    setPlannerUrl(nextUrl);
    setApiKey(nextKey);
    setAllowedOriginsText(nextOriginsText);
    setAllowAllSites(nextAllowAll);
    setFallbackToLocal(nextFallback);
    void chrome.storage.local.set({
      plannerConfig: {
        mode: nextMode,
        plannerUrl: nextUrl.trim(),
        apiKey: nextKey,
        allowedOrigins: nextOriginsText.split(",").map((s) => s.trim()).filter(Boolean),
        allowAllSites: nextAllowAll,
        maxSteps: 8,
        timeoutMs: 15000,
        fallbackToLocal: nextFallback,
      },
    });
  };

  const saveVoiceSettings = (nextTts: boolean, nextWebSpeech: boolean) => {
    setTtsEnabled(nextTts);
    setAllowWebSpeech(nextWebSpeech);
    void chrome.storage.local.set({ voiceSettings: { ttsEnabled: nextTts, allowWebSpeech: nextWebSpeech } });
  };

  const push = (line: string) =>
    setLog((l) => [`${new Date().toLocaleTimeString()}  ${line}`, ...l].slice(0, 50));

  const send = (action: Action): Promise<ActionResult> =>
    chrome.runtime.sendMessage({ type: "RUN_ACTION", action });

  const askUserConfirmation = (action: Action, reason: string): Promise<ConfirmChoice> =>
    new Promise((resolve) => {
      confirmResolver.current = resolve;
      setPendingConfirm({ action, reason });
    });

  const resolveConfirm = (choice: ConfirmChoice) => {
    setPendingConfirm(null);
    confirmResolver.current?.(choice);
    confirmResolver.current = null;
  };

  const executeInstruction = async (rawInstruction: string) => {
    const trimmed = rawInstruction.trim();
    if (!trimmed) {
      push("FAIL Type a command first.");
      return;
    }

    setBusy(true);
    setAnswerSummary(null);
    const tTotal0 = performance.now();
    const history: { action_type: string; target?: string; ok: boolean }[] = [];
    let totalSnapMs = 0;
    let totalNameMs = 0;
    let totalPlanMs = 0;
    let totalExecMs = 0;
    let lastSource = "local";

    try {
      for (let turn = 1; turn <= MAX_AGENT_TURNS; turn++) {
        setHudState("thinking");
        setHudDetail(turn === 1 ? "Sanitizing DOM & planning..." : `Re-observing page (turn ${turn}/${MAX_AGENT_TURNS})...`);

        const plan: PlanStepReply = await chrome.runtime.sendMessage({
          type: "PLAN_COMMAND",
          instruction: trimmed,
          history,
        });

        if (!plan?.ok) {
          setHudState("error");
          setHudDetail(plan?.error ?? "Planning failed");
          push(`FAIL ${plan?.error ?? "Planning failed"}`);
          if (ttsEnabled) speakLocal("Action blocked.");
          return;
        }

        lastSource = plan.source;
        totalSnapMs += plan.timings.snapshotMs;
        totalNameMs += plan.timings.nameModelMs;
        totalPlanMs += plan.timings.plannerMs;
        if (plan.summary) setAnswerSummary(plan.summary);

        push(`PLAN t${turn} (${plan.source}) -> ${plan.actions.map((a) => a.type).join(", ") || "summary/done"}`);

        if (plan.actions.length === 0) {
          break;
        }

        setHudState("acting");
        const tExec0 = performance.now();
        let pausedForManualStep = false;

        for (let i = 0; i < plan.actions.length; i++) {
          const a = plan.actions[i];
          const risk = plan.risks[i];
          if (risk?.risky) {
            setHudDetail(`Awaiting approval: ${risk.reason ?? a.type}`);
            const choice = await askUserConfirmation(a, risk.reason ?? "Risky action");
            if (choice === "cancel") {
              push(`CANCELLED ${a.type} (${risk.reason})`);
              setHudState("idle");
              setHudDetail("Cancelled by user");
              return;
            }
            if (choice === "manual-resume") {
              push(`MANUAL STEP COMPLETED -> re-observing page`);
              history.push({ action_type: a.type, target: actionTargetLabel(a), ok: true });
              pausedForManualStep = true;
              break;
            }
          }

          setHudDetail(`Executing ${a.type}`);
          const res = await send(a);
          push(`${a.type} -> ${res.ok ? "OK" : "FAIL"} ${res.detail}`);
          history.push({ action_type: a.type, target: actionTargetLabel(a), ok: res.ok });
          if (!res.ok) {
            setHudState("error");
            setHudDetail(res.detail);
            return;
          }
          await sleep(400);
        }

        totalExecMs += Math.round(performance.now() - tExec0);

        if (plan.done === true && !pausedForManualStep) {
          break;
        }

        // Wait for any page navigation or SPA re-render before next observe->plan turn
        await chrome.runtime.sendMessage({ type: "WAIT_FOR_SETTLE" });
      }

      const totalMs = Math.round(performance.now() - tTotal0);
      setMetrics({
        snapshotMs: totalSnapMs,
        nameModelMs: totalNameMs,
        visionMs: 0,
        plannerMs: totalPlanMs,
        execMs: totalExecMs,
        totalMs,
        source: lastSource,
      });
      setHudState("idle");
      setHudDetail(`Completed (${totalMs} ms)`);
      if (ttsEnabled) speakLocal(answerSummary ?? `Done in ${totalMs} milliseconds.`);
    } finally {
      setBusy(false);
    }
  };

  const runVoiceTurn = async () => {
    setBusy(true);
    setHudState("listening");
    setHudDetail(allowWebSpeech ? "Listening (browser Speech API)..." : "Checking on-device Whisper...");
    try {
      const res = await transcribeOnce(allowWebSpeech);
      if (!res.ok || !res.transcript) {
        if (res.needsMicPermission) setNeedsMicGrant(true);
        setHudState("error");
        setHudDetail(res.error ?? "Voice input unavailable");
        push(`VOICE -> ${res.error ?? "unavailable"}`);
        return;
      }
      setNeedsMicGrant(false);
      const wake = matchWakeWord(res.transcript);
      const spokenCmd = wake.matched ? wake.command : res.transcript;
      setCmd(spokenCmd);
      push(`VOICE (${res.provider}${wake.matched ? ", wake ok" : ""}) -> "${spokenCmd}"`);
      if (!spokenCmd) {
        setHudState("idle");
        setHudDetail("Heard wake word; waiting for command");
        return;
      }
      await executeInstruction(spokenCmd);
    } finally {
      setBusy(false);
    }
  };

  const ping = async () => {
    const res: ActionResult = await chrome.runtime.sendMessage({ type: "PING_ACTIVE_TAB" });
    push(`PING -> ${res.ok ? "OK" : "FAIL"} ${res.detail}`);
  };

  const run = async () => {
    let action: Action;
    try {
      action = JSON.parse(json);
    } catch {
      push("FAIL Invalid JSON");
      return;
    }
    const res = await send(action);
    push(`${action.type} -> ${res.ok ? "OK" : "FAIL"} ${res.detail}`);
  };

  const runPreview = async () => {
    setBusy(true);
    setHudState("thinking");
    setHudDetail("Running local redaction preview...");
    const t0 = performance.now();
    try {
      const res: PreviewResult = await chrome.runtime.sendMessage({ type: "GET_SANITIZED_PREVIEW" });
      setPreview(res);
      push(`PREVIEW -> ${res.ok ? "OK" : "FAIL"} ${res.detail}`);
      setHudState(res.ok ? "idle" : "error");
      setHudDetail(res.ok ? `Preview ready (${Math.round(performance.now() - t0)} ms)` : res.detail);
    } finally {
      setBusy(false);
    }
  };

  const snap = preview?.snapshot;

  return (
    <div style={{ padding: 12 }}>
      <h3 style={{ margin: "0 0 10px" }}>🛰️ Aethera AI · Console</h3>

      <HudOrb state={hudState} detail={hudDetail} />

      {micTabStatus && (
        <div style={{ ...box, border: "1px solid #3fb950", background: "#0d2115", fontSize: 12 }}>
          {micTabStatus}
        </div>
      )}

      {needsMicGrant && (
        <div style={{ ...box, border: "1px solid #d29922", background: "#211a08", fontSize: 12 }}>
          <div style={{ marginBottom: 6 }}>
            Chrome suppresses microphone permission popups inside a side panel. Open a tab once to click Allow:
          </div>
          <button
            style={{ ...btn, background: "#2ea043" }}
            onClick={() => chrome.tabs.create({ url: chrome.runtime.getURL("sidepanel.html?grantMic=1") })}
          >
            Grant mic access (opens tab)
          </button>
        </div>
      )}

      {pendingConfirm && (
        <div style={{ ...box, border: "1px solid #d29922", background: "#211a08" }}>
          <div style={{ fontWeight: 600, color: "#f2cc60", marginBottom: 4 }}>Confirm sensitive action</div>
          <div style={{ fontSize: 12, marginBottom: 6 }}>{pendingConfirm.reason}</div>
          <pre style={{ fontSize: 11, margin: "0 0 8px", whiteSpace: "pre-wrap" }}>
            {JSON.stringify(pendingConfirm.action)}
          </pre>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            <button style={{ ...btn, background: "#2ea043" }} onClick={() => resolveConfirm("approve")}>
              Approve action
            </button>
            <button style={{ ...btn, background: "#1f6feb" }} onClick={() => resolveConfirm("manual-resume")}>
              I completed login/CAPTCHA — Continue
            </button>
            <button style={{ ...btn, background: "#da3633" }} onClick={() => resolveConfirm("cancel")}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* ---------- Agent command ---------- */}
      <div style={box}>
        <div style={{ marginBottom: 6 }}>Tell Aethera what to do</div>
        <input
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !busy && executeInstruction(cmd)}
          placeholder='e.g. open telemetry then search bus'
          style={{ ...inputCss, padding: 8 }}
        />
        <div style={{ marginTop: 8, display: "flex", flexWrap: "wrap", gap: 6 }}>
          <button style={btn} onClick={() => executeInstruction(cmd)} disabled={busy}>
            {busy ? "Working..." : "Run"}
          </button>
          <button style={{ ...btn, background: "#238636" }} onClick={runVoiceTurn} disabled={busy}>
            🎙️ Voice
          </button>
        </div>
        <div style={{ fontSize: 11, opacity: 0.7, marginTop: 6 }}>
          summarize this page · search for X · type X in Y · select X in Y · click/open Z · scroll down · chain with "then"
        </div>
      </div>

      {answerSummary && (
        <div style={{ ...box, border: "1px solid #3fb95055", background: "#0b1e16" }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: "#7ee787", marginBottom: 4 }}>Page Summary / Planner Response</div>
          <div style={{ fontSize: 12, whiteSpace: "pre-wrap", lineHeight: 1.4 }}>{answerSummary}</div>
        </div>
      )}

      <LatencyProfiler metrics={metrics} />

      {/* ---------- Planner & Voice settings ---------- */}
      <details style={box}>
        <summary style={{ cursor: "pointer", fontSize: 13 }}>Planner &amp; Voice Settings</summary>
        <div style={{ marginTop: 8, fontSize: 12 }}>
          <label style={{ display: "block", marginBottom: 6 }}>
            Planner Mode:
            <select
              value={plannerMode}
              onChange={(e) => savePlannerConfig({ mode: e.target.value as "local" | "backend" })}
              style={{ ...inputCss, marginTop: 4 }}
            >
              <option value="local">Local rule planner (100% offline)</option>
              <option value="backend">FastAPI LLM Planner (sanitized JSON only)</option>
            </select>
          </label>
          {plannerMode === "backend" && (
            <>
              <label style={{ display: "block", marginBottom: 6 }}>
                Planner Endpoint Origin:
                <input value={plannerUrl} onChange={(e) => savePlannerConfig({ plannerUrl: e.target.value })} style={inputCss} />
              </label>
              <label style={{ display: "block", marginBottom: 6 }}>
                Planner API Key (stored locally in Chrome):
                <input type="password" value={apiKey} onChange={(e) => savePlannerConfig({ apiKey: e.target.value })} style={inputCss} />
              </label>
              <label style={{ display: "block", marginBottom: 6 }}>
                <input type="checkbox" checked={allowAllSites} onChange={(e) => savePlannerConfig({ allowAllSites: e.target.checked })} /> Allow all HTTP/HTTPS websites (still masks PII &amp; confirms sensitive actions)
              </label>
              {!allowAllSites && (
                <label style={{ display: "block", marginBottom: 6 }}>
                  Allowed Page Origins (comma-separated):
                  <input value={allowedOriginsText} onChange={(e) => savePlannerConfig({ allowedOriginsText: e.target.value })} style={inputCss} />
                </label>
              )}
              <label style={{ display: "block", marginBottom: 8 }}>
                <input type="checkbox" checked={fallbackToLocal} onChange={(e) => savePlannerConfig({ fallbackToLocal: e.target.checked })} /> Fall back to local planner when backend is offline
              </label>
            </>
          )}
          <hr style={{ borderColor: "#234", margin: "8px 0" }} />
          <label style={{ display: "block", marginBottom: 6 }}>
            <input type="checkbox" checked={ttsEnabled} onChange={(e) => saveVoiceSettings(e.target.checked, allowWebSpeech)} /> Local TTS confirmation (local voices only)
          </label>
          <label style={{ display: "block", color: "#f2cc60" }}>
            <input type="checkbox" checked={allowWebSpeech} onChange={(e) => saveVoiceSettings(ttsEnabled, e.target.checked)} /> Non-private Web Speech fallback (OFF by default; sends audio to Chrome speech service)
          </label>
        </div>
      </details>

      <VisionPanel />

      {/* ---------- Sanitized preview ---------- */}
      <div style={box}>
        <div style={{ marginBottom: 6 }}>Privacy: Sanitized Preview</div>
        <button style={btn} onClick={runPreview} disabled={busy}>
          {busy ? "Working..." : "Preview sanitized view"}
        </button>

        {preview && !preview.ok && <div style={{ color: "#ff7b72", marginTop: 8 }}>{preview.detail}</div>}

        {preview?.ok && preview.imageDataUrl && snap && (
          <div style={{ marginTop: 10 }}>
            <img src={preview.imageDataUrl} alt="redacted view" style={{ width: "100%", border: "1px solid #234", borderRadius: 4 }} />
            <div style={{ fontSize: 12, marginTop: 6 }}>
              nodes: {snap.stats.nodes} · PII spans: {snap.stats.redactedSpans} · masked regions: {snap.stats.maskedRegions}
            </div>
            <div style={{ fontSize: 12, wordBreak: "break-all" }}>by type: {JSON.stringify(snap.stats.byType)}</div>
            <details style={{ marginTop: 6 }}>
              <summary style={{ cursor: "pointer" }}>Sanitized layout JSON (first 15 nodes)</summary>
              <pre style={{ fontSize: 11, whiteSpace: "pre-wrap", maxHeight: 220, overflow: "auto" }}>
                {JSON.stringify(snap.nodes.slice(0, 15), null, 1)}
              </pre>
            </details>
          </div>
        )}
      </div>

      {/* ---------- Manual console (debug) ---------- */}
      <details style={box}>
        <summary style={{ cursor: "pointer" }}>Manual action console (debug)</summary>
        <div style={{ marginTop: 8 }}>
          <button style={btn} onClick={ping}>Ping active tab</button>
        </div>
        <textarea
          value={json}
          onChange={(e) => setJson(e.target.value)}
          rows={7}
          style={{ ...inputCss, fontFamily: "monospace", marginTop: 8 }}
        />
        <div style={{ marginTop: 8 }}>
          <button style={btn} onClick={run}>Execute</button>
          <button style={{ ...btn, background: "#30363d" }} onClick={() => setJson(JSON.stringify({ type: "TYPE_INTO", target: "search", text: "bus", clear: true }, null, 2))}>TYPE_INTO sample</button>
          <button style={{ ...btn, background: "#30363d" }} onClick={() => setJson(JSON.stringify({ type: "CLICK_TARGET", target: "operators" }, null, 2))}>CLICK_TARGET sample</button>
        </div>
      </details>

      <div style={box}>
        <div style={{ marginBottom: 6 }}>Log</div>
        <pre style={{ margin: 0, fontSize: 12, whiteSpace: "pre-wrap" }}>{log.join("\n") || "-"}</pre>
      </div>
    </div>
  );
}
