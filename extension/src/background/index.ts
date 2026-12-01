import type { ActionResult, Msg, PlanStepReply, PreviewResult, SanitizedSnapshot } from "../shared/types";
import { blobToDataUrl, redactImageBlob } from "../sanitizer/canvasMasker";
import { piiMaskRects } from "../vision/yoloxCodec";
import type { BenchReply, NameModelReply, VisionReply } from "../vision/messages";
import { DEFAULT_PLANNER_CONFIG, planWithPolicy, type PlannerConfig } from "./plannerClient";
import type { StepHistoryItem } from "./payloadBuilder";

// Runs every time the service worker starts (not just on install).
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((e) => console.error("[AETHERA] sidePanel behavior error", e));

// Fallback: if the behavior above is ever ignored, open the panel manually.
chrome.action.onClicked.addListener((tab) => {
  if (tab.windowId !== undefined) {
    chrome.sidePanel
      .open({ windowId: tab.windowId })
      .catch((e) => console.error("[AETHERA] sidePanel.open error", e));
  }
});

type TabResult = { tab: chrome.tabs.Tab & { id: number } } | { error: string };

async function getAutomatableTab(): Promise<TabResult> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id) return { error: "No active tab found" };
  const url = tab.url ?? "";
  if (/^(chrome|chrome-extension|edge|about):/.test(url) || url.includes("chromewebstore.google.com")) {
    return { error: `Cannot automate restricted page: ${url}` };
  }
  return { tab: tab as chrome.tabs.Tab & { id: number } };
}

async function routeToActiveTab(payload: Msg): Promise<ActionResult> {
  const res = await getAutomatableTab();
  if ("error" in res) return { ok: false, detail: res.error };
  try {
    return (await chrome.tabs.sendMessage(res.tab.id, payload)) as ActionResult;
  } catch {
    return { ok: false, detail: "Content script not reachable. Refresh the target tab and try again." };
  }
}

/* ---------- on-device vision (offscreen document) ---------- */

let creating: Promise<void> | null = null;

async function ensureOffscreen(): Promise<void> {
  const ctxs = await (chrome.runtime as any).getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (ctxs.length) return;
  if (!creating) {
    creating = chrome.offscreen
      .createDocument({
        url: "offscreen.html",
        // Chrome has no "ML inference" reason; WORKERS is the closest. If Chrome rejects it, try "TESTING" while developing.
        reasons: ["WORKERS"] as unknown as chrome.offscreen.Reason[],
        justification: "Run on-device ONNX vision models for privacy redaction",
      })
      .finally(() => {
        creating = null;
      });
  }
  await creating;
}

async function askVision<T>(msg: Record<string, unknown>): Promise<T> {
  await ensureOffscreen();
  let lastErr: unknown;
  for (let i = 0; i < 4; i++) {
    try {
      return (await chrome.runtime.sendMessage({ target: "offscreen", ...msg })) as T;
    } catch (e) {
      lastErr = e; // the offscreen script may still be starting
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  throw lastErr;
}

async function visionEnabled(): Promise<boolean> {
  const { visionEnabled } = await chrome.storage.local.get("visionEnabled");
  return visionEnabled !== false; // default: ON
}

async function nameModelEnabled(): Promise<boolean> {
  const { nameModelEnabled } = await chrome.storage.local.get("nameModelEnabled");
  return nameModelEnabled === true; // default: OFF (Phase 6 clean-sentence FP rate ~15-17%)
}

async function collectSanitizedSnapshot(tabId: number): Promise<{ ok: true; snapshot: SanitizedSnapshot; nameNote: string } | { ok: false; detail: string }> {
  try {
    if (!(await nameModelEnabled())) {
      const r = await chrome.tabs.sendMessage(tabId, { type: "SNAPSHOT" });
      if (!r?.ok) return { ok: false, detail: r?.detail ?? "Snapshot failed" };
      return { ok: true, snapshot: r.snapshot as SanitizedSnapshot, nameNote: "" };
    }
    const rec = await chrome.tabs.sendMessage(tabId, { type: "RECORD_STRINGS" });
    if (!rec?.ok) return { ok: false, detail: rec?.detail ?? "String recording failed" };
    const nm = await askVision<NameModelReply>({ type: "NAME_DETECT", strings: rec.strings ?? [] });
    if (!nm || !nm.ok) {
      return {
        ok: false,
        detail: `Name model unavailable, no snapshot released (fail closed): ${nm?.error ?? "no reply"}. Turn Name model off in the panel to continue.`,
      };
    }
    const primed = await chrome.tabs.sendMessage(tabId, { type: "PRIME_NAMES", spans: nm.spans });
    if (!primed?.ok) return { ok: false, detail: primed?.detail ?? "Primed snapshot failed" };
    return { ok: true, snapshot: primed.snapshot as SanitizedSnapshot, nameNote: `; names wasm ${Math.round(nm.totalMs)} ms` };
  } catch {
    return { ok: false, detail: "Content script not reachable. Refresh the target tab and try again." };
  }
}

/**
 * Privacy pipeline: snapshot DOM -> capture screenshot -> (vision model adds PII boxes, locally)
 * -> black out masks (offscreen canvas) -> return ONLY the redacted image.
 * Any failure returns ok:false and NO image (fail closed).
 */
async function getSanitizedPreview(): Promise<PreviewResult> {
  const res = await getAutomatableTab();
  if ("error" in res) return { ok: false, detail: res.error };

  const snapRes = await collectSanitizedSnapshot(res.tab.id);
  if (!snapRes.ok) return { ok: false, detail: snapRes.detail };
  const snapshot = snapRes.snapshot;

  if (!snapshot.stats.complete) {
    return { ok: false, detail: "Page too complex to scan completely. Refusing to produce a preview (fail closed)." };
  }

  try {
    const dataUrl = await chrome.tabs.captureVisibleTab(res.tab.windowId, { format: "png" });

    let visionNote = "";
    if (await visionEnabled()) {
      const v = await askVision<VisionReply>({ type: "VISION_DETECT", dataUrl });
      if (!v || !v.ok) {
        return {
          ok: false,
          detail: `Vision model unavailable, no image released (fail closed): ${v?.error ?? "no reply"}. Turn Vision off in the panel to continue with DOM masking only.`,
        };
      }
      const rects = piiMaskRects(v.dets, v.imgW / snapshot.viewport.w, snapshot.viewport.w, snapshot.viewport.h);
      snapshot.maskRects.push(...rects);
      snapshot.stats.maskedRegions = snapshot.maskRects.length;
      snapshot.stats.byType["VISION_PII"] = rects.length;
      visionNote = `; vision ${v.ep} ${Math.round(v.totalMs)} ms, ${rects.length} PII box(es)`;
    }

    const raw = await (await fetch(dataUrl)).blob();
    const redacted = await redactImageBlob(raw, snapshot.maskRects, snapshot.viewport);
    return {
      ok: true,
      detail: `Masked ${snapshot.stats.maskedRegions} region(s), ${snapshot.stats.redactedSpans} PII span(s)${snapRes.nameNote}${visionNote}`,
      imageDataUrl: await blobToDataUrl(redacted),
      snapshot,
    };
  } catch (err) {
    return { ok: false, detail: `Redaction failed, no image released: ${(err as Error).message}` };
  }
}

/** Timing benchmark on the current tab. The screenshot stays inside the extension; only timings are returned. */
async function visionBench(): Promise<BenchReply> {
  const res = await getAutomatableTab();
  if ("error" in res) return { ok: false, error: res.error };
  try {
    const dataUrl = await chrome.tabs.captureVisibleTab(res.tab.windowId, { format: "png" });
    return await askVision<BenchReply>({ type: "VISION_BENCH", dataUrl });
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

async function getPlannerConfig(): Promise<PlannerConfig> {
  const stored = await chrome.storage.local.get("plannerConfig");
  return { ...DEFAULT_PLANNER_CONFIG, ...(stored.plannerConfig ?? {}) };
}

async function handlePlanCommand(instruction: string, history: StepHistoryItem[] = []): Promise<PlanStepReply> {
  const res = await getAutomatableTab();
  if ("error" in res) return { ok: false, error: res.error };

  const tSnap = performance.now();
  const snapRes = await collectSanitizedSnapshot(res.tab.id);
  const snapshotMs = Math.round(performance.now() - tSnap);
  if (!snapRes.ok) return { ok: false, error: snapRes.detail };
  if (!snapRes.snapshot.stats.complete) {
    return { ok: false, error: "Page too complex to scan completely. Refusing to plan (fail closed)." };
  }

  const cfg = await getPlannerConfig();
  const planned = await planWithPolicy(instruction, snapRes.snapshot, history, cfg);
  if (!planned.ok) return { ok: false, error: planned.error };

  const nameMatch = snapRes.nameNote.match(/(\d+)\s*ms/);
  const nameModelMs = nameMatch ? parseInt(nameMatch[1], 10) : 0;

  return {
    ok: true,
    source: planned.source,
    actions: planned.actions,
    risks: planned.risks,
    summary: planned.summary,
    done: planned.done,
    timings: { snapshotMs, nameModelMs, plannerMs: planned.plannerMs },
  };
}

async function waitForPageSettle(timeoutMs = 8000): Promise<ActionResult> {
  const res = await getAutomatableTab();
  if ("error" in res) return { ok: false, detail: res.error };
  const tabId = res.tab.id;
  const deadline = Date.now() + timeoutMs;

  // Give clicks a brief moment to initiate navigation before polling tab status
  await new Promise((r) => setTimeout(r, 350));

  while (Date.now() < deadline) {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab.status === "complete") {
        const pong = (await chrome.tabs.sendMessage(tabId, { type: "PING" })) as ActionResult;
        if (pong?.ok) return { ok: true, detail: "Page settled" };
      }
    } catch {
      // Content script is reloading during navigation; retry until deadline
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return { ok: false, detail: "Timed out waiting for page to settle" };
}

chrome.runtime.onMessage.addListener((msg: Msg, _sender, sendResponse) => {
  if (msg.type === "RUN_ACTION") {
    routeToActiveTab({ type: "EXECUTE_ACTION", action: msg.action }).then(sendResponse);
    return true;
  }
  if (msg.type === "PING_ACTIVE_TAB") {
    routeToActiveTab({ type: "PING" }).then(sendResponse);
    return true;
  }
  if (msg.type === "GET_SANITIZED_PREVIEW") {
    getSanitizedPreview().then(sendResponse);
    return true;
  }
  if (msg.type === "VISION_BENCH") {
    visionBench().then(sendResponse);
    return true;
  }
  if (msg.type === "PLAN_COMMAND") {
    handlePlanCommand(msg.instruction, msg.history ?? []).then(sendResponse);
    return true;
  }
  if (msg.type === "WAIT_FOR_SETTLE") {
    waitForPageSettle().then(sendResponse);
    return true;
  }
});