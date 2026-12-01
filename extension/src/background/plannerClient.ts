import { validatePlanActions } from "../shared/actionValidator";
import { assessActionRisk, type RiskAssessment } from "../shared/riskPolicy";
import type { Action, SanitizedSnapshot } from "../shared/types";
import { planCommand } from "../sidepanel/localPlanner";
import { DEFAULT_ALLOWED_ORIGINS, isOriginAllowed } from "./domainPolicy";
import { postPlannerJson } from "./egressGuard";
import { buildPlannerPayload, type StepHistoryItem } from "./payloadBuilder";

export interface PlannerConfig {
  mode: "local" | "backend";
  plannerUrl: string;
  apiKey: string;
  allowedOrigins: string[];
  allowAllSites?: boolean;
  maxSteps: number;
  timeoutMs: number;
  fallbackToLocal: boolean;
}

export const DEFAULT_PLANNER_CONFIG: PlannerConfig = {
  mode: "local",
  plannerUrl: "http://127.0.0.1:8000",
  apiKey: "",
  allowedOrigins: DEFAULT_ALLOWED_ORIGINS,
  allowAllSites: false,
  maxSteps: 8,
  timeoutMs: 15000,
  fallbackToLocal: true,
};

export type PlanOutcome =
  | {
      ok: true;
      source: "backend" | "local" | "local-fallback";
      actions: Action[];
      risks: RiskAssessment[];
      summary?: string;
      done?: boolean;
      plannerMs: number;
    }
  | { ok: false; error: string };

function summarizeLocally(snapshot: SanitizedSnapshot): string {
  const title = snapshot.page.title || snapshot.page.origin;
  const controls = snapshot.nodes.filter((n) => n.interactive && n.text.trim()).map((n) => n.text.trim());
  const text = snapshot.nodes.filter((n) => !n.interactive && n.text.trim()).map((n) => n.text.trim());
  const parts = [`Page: ${title} (${snapshot.page.origin}${snapshot.page.path}).`];
  if (controls.length) parts.push(`Controls: ${[...new Set(controls)].slice(0, 10).join(", ")}.`);
  if (text.length) parts.push(`Highlights: ${[...new Set(text)].slice(0, 6).join(" | ")}.`);
  return parts.join(" ").slice(0, 1500);
}

export async function planWithPolicy(
  instruction: string,
  snapshot: SanitizedSnapshot,
  history: StepHistoryItem[],
  config: PlannerConfig,
  fetchImpl?: typeof fetch
): Promise<PlanOutcome> {
  const maxSteps = Math.max(1, Math.min(config.maxSteps || 8, 8));

  const runLocal = (source: "local" | "local-fallback", reason?: string): PlanOutcome => {
    const t0 = performance.now();
    if (/\b(summarize|summary|describe|what is on this page)\b/i.test(instruction)) {
      return {
        ok: true,
        source,
        actions: [],
        risks: [],
        summary: summarizeLocally(snapshot),
        done: true,
        plannerMs: Math.round(performance.now() - t0),
      };
    }

    const local = planCommand(instruction);
    if (!local.ok) {
      return { ok: false, error: reason ? `${reason}; offline fallback failed: ${local.error}` : local.error };
    }
    const capped = local.actions.slice(0, maxSteps);
    const checked = validatePlanActions(capped, snapshot.viewport);
    if (!checked.ok) return { ok: false, error: checked.error };
    return {
      ok: true,
      source,
      actions: checked.actions,
      risks: checked.actions.map((a) => assessActionRisk(a, snapshot)),
      summary: reason ? `Offline fallback (${reason})` : "Local rule planner",
      done: true,
      plannerMs: Math.round(performance.now() - t0),
    };
  };

  if (config.mode === "local") {
    return runLocal("local");
  }

  if (!isOriginAllowed(snapshot.page.origin, config.allowedOrigins, Boolean(config.allowAllSites))) {
    return {
      ok: false,
      error: `Domain "${snapshot.page.origin}" is not in the planner allowlist. Enable "Allow all HTTP/HTTPS sites" or add it in Planner Settings.`,
    };
  }

  let payload;
  try {
    payload = buildPlannerPayload(instruction, snapshot, history);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }

  const net = await postPlannerJson(payload, {
    plannerUrl: config.plannerUrl,
    apiKey: config.apiKey,
    timeoutMs: config.timeoutMs,
    fetchImpl,
  });

  if (!net.ok) {
    if (net.networkError && config.fallbackToLocal) {
      return runLocal("local-fallback", net.error);
    }
    return { ok: false, error: net.error };
  }

  const rawObj = net.data as { actions?: unknown; summary?: unknown; done?: unknown } | null;
  if (!rawObj || typeof rawObj !== "object") {
    return { ok: false, error: "Planner returned non-object JSON" };
  }

  const rawActions = Array.isArray(rawObj.actions) ? rawObj.actions.slice(0, maxSteps) : rawObj.actions;
  const validated = validatePlanActions(rawActions, snapshot.viewport);
  if (!validated.ok) return { ok: false, error: validated.error };

  return {
    ok: true,
    source: "backend",
    actions: validated.actions,
    risks: validated.actions.map((a) => assessActionRisk(a, snapshot)),
    summary: typeof rawObj.summary === "string" ? rawObj.summary : undefined,
    done: typeof rawObj.done === "boolean" ? rawObj.done : validated.actions.length === 0,
    plannerMs: net.rttMs,
  };
}
