import type { Action, LayoutNode, SanitizedSnapshot } from "./types";

export interface RiskAssessment {
  risky: boolean;
  reason?: string;
}

const RISKY_VERBS_RE = /\b(submit|delete|remove|erase|drop|export|download|send|transfer|reset|publish|confirm|approve|pay|checkout|purchase)\b/i;
const PASSWORD_RE = /\b(password|passwd|pwd|passcode|pin|otp|secret|token|api[-_ ]?key)\b/i;

function pointInsideNode(x: number, y: number, n: LayoutNode): boolean {
  return x >= n.rect.x && x <= n.rect.x + n.rect.w && y >= n.rect.y && y <= n.rect.y + n.rect.h;
}

function isSensitiveNode(n: LayoutNode): boolean {
  return n.sensitive || (n.inputType ?? "").toLowerCase() === "password";
}

export function assessActionRisk(action: Action, snapshot?: SanitizedSnapshot): RiskAssessment {
  if (action.type === "CLICK_TARGET") {
    if (PASSWORD_RE.test(action.target)) {
      return { risky: true, reason: `Targets sensitive credential element "${action.target}"` };
    }
    if (RISKY_VERBS_RE.test(action.target)) {
      return { risky: true, reason: `High-impact action on "${action.target}"` };
    }
  }

  if (action.type === "TYPE_INTO") {
    if (PASSWORD_RE.test(action.target)) {
      return { risky: true, reason: `Targets sensitive/password field "${action.target}"` };
    }
    if (RISKY_VERBS_RE.test(action.target)) {
      return { risky: true, reason: `Targets sensitive action field "${action.target}"` };
    }
    if (snapshot) {
      const targetLower = action.target.toLowerCase();
      const matched = snapshot.nodes.find(
        (n) => isSensitiveNode(n) && n.text.toLowerCase().includes(targetLower)
      );
      if (matched) {
        return { risky: true, reason: `Matched sensitive node "${matched.text || matched.tag}"` };
      }
    }
  }

  if ((action.type === "CLICK" || action.type === "TYPE") && action.x !== undefined && action.y !== undefined && snapshot) {
    const hit = snapshot.nodes.find((n) => pointInsideNode(action.x!, action.y!, n));
    if (hit) {
      if (isSensitiveNode(hit)) {
        return { risky: true, reason: `Coordinates hit sensitive element (${hit.inputType ?? hit.tag})` };
      }
      if (RISKY_VERBS_RE.test(hit.text)) {
        return { risky: true, reason: `Coordinates hit high-impact control "${hit.text}"` };
      }
    }
  }

  return { risky: false };
}
