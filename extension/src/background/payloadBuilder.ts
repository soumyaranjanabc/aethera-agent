import { redactText } from "../sanitizer/detector";
import type { LayoutNode, SanitizedSnapshot } from "../shared/types";

export interface StepHistoryItem {
  action_type: string;
  target?: string;
  ok: boolean;
}

export interface PlannerRequestPayload {
  instruction: string;
  snapshot: {
    page: { origin: string; path: string; title: string };
    viewport: { w: number; h: number; dpr: number };
    nodes: LayoutNode[];
  };
  history: StepHistoryItem[];
}

const FORBIDDEN_DATA_RE = /data:image\//i;

/**
 * Builds the minimal outbound planner payload:
 * - Redacts PII from the user's instruction as well as node text/title/path.
 * - Excludes maskRects, stats, and any screenshot/pixel fields.
 * - Fails closed if any data:image/ URL or raw screenshot marker is present.
 */
export function buildPlannerPayload(
  rawInstruction: string,
  snapshot: SanitizedSnapshot,
  history: StepHistoryItem[] = []
): PlannerRequestPayload {
  if (!snapshot.stats.complete) {
    throw new Error("Snapshot incomplete; refusing to build planner payload (fail closed)");
  }

  const instruction = redactText(rawInstruction.trim()).text.slice(0, 500);
  if (!instruction) {
    throw new Error("Instruction is empty");
  }

  const safeNodes: LayoutNode[] = snapshot.nodes.map((n) => ({
    id: n.id,
    tag: n.tag,
    role: n.role,
    ...(n.inputType ? { inputType: n.inputType } : {}),
    text: redactText(n.text).text.slice(0, 200),
    rect: { x: n.rect.x, y: n.rect.y, w: n.rect.w, h: n.rect.h },
    interactive: n.interactive,
    sensitive: n.sensitive,
    redactions: n.redactions,
  }));

  const payload: PlannerRequestPayload = {
    instruction,
    snapshot: {
      page: {
        origin: snapshot.page.origin,
        path: redactText(snapshot.page.path).text.slice(0, 512),
        title: redactText(snapshot.page.title).text.slice(0, 200),
      },
      viewport: {
        w: snapshot.viewport.w,
        h: snapshot.viewport.h,
        dpr: snapshot.viewport.dpr,
      },
      nodes: safeNodes,
    },
    history: history.slice(-10).map((h) => ({
      action_type: h.action_type.slice(0, 32),
      ...(h.target ? { target: redactText(h.target).text.slice(0, 120) } : {}),
      ok: Boolean(h.ok),
    })),
  };

  const serialized = JSON.stringify(payload);
  if (FORBIDDEN_DATA_RE.test(serialized)) {
    throw new Error("Forbidden image data detected in outbound planner payload");
  }

  return payload;
}
