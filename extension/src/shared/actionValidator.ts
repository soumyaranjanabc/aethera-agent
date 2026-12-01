import actionSchema from "../../../shared/action.schema.json";
import type { Action } from "./types";

export interface ViewportBounds {
  w: number;
  h: number;
}

export interface ValidationResult {
  ok: true;
  actions: Action[];
}

export interface ValidationError {
  ok: false;
  error: string;
}

const MAX_ACTIONS = actionSchema.properties.actions.maxItems;
const ALLOWED_PRESS_KEYS = new Set<string>(actionSchema.$defs.PressAction.properties.key.enum);
const MAX_TEXT_LEN = actionSchema.$defs.TypeAction.properties.text.maxLength;
const MAX_TARGET_LEN = actionSchema.$defs.TypeIntoAction.properties.target.maxLength;

function isFiniteNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function hasOnlyKeys(obj: Record<string, unknown>, allowed: string[]): boolean {
  const set = new Set(allowed);
  return Object.keys(obj).every((k) => set.has(k));
}

function validateCoord(v: unknown, max: number, label: string): string | null {
  if (!isFiniteNum(v)) return `${label} must be a finite number`;
  if (v < 0 || v > max) return `${label}=${v} is outside viewport [0, ${max}]`;
  return null;
}

export function validateSingleAction(raw: unknown, viewport?: ViewportBounds): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "Action must be an object";
  const a = raw as Record<string, unknown>;
  const maxW = viewport ? viewport.w : 10000;
  const maxH = viewport ? viewport.h : 10000;

  switch (a.type) {
    case "CLICK": {
      if (!hasOnlyKeys(a, ["type", "x", "y"])) return "CLICK has unexpected properties";
      return validateCoord(a.x, maxW, "CLICK.x") ?? validateCoord(a.y, maxH, "CLICK.y");
    }
    case "TYPE": {
      if (!hasOnlyKeys(a, ["type", "text", "x", "y"])) return "TYPE has unexpected properties";
      if (typeof a.text !== "string" || a.text.length < 1 || a.text.length > MAX_TEXT_LEN) {
        return `TYPE.text must be 1..${MAX_TEXT_LEN} chars`;
      }
      if (a.x !== undefined) {
        const err = validateCoord(a.x, maxW, "TYPE.x");
        if (err) return err;
      }
      if (a.y !== undefined) {
        const err = validateCoord(a.y, maxH, "TYPE.y");
        if (err) return err;
      }
      return null;
    }
    case "SCROLL": {
      if (!hasOnlyKeys(a, ["type", "dy", "dx"])) return "SCROLL has unexpected properties";
      if (!isFiniteNum(a.dy) || a.dy < -5000 || a.dy > 5000) return "SCROLL.dy out of bounds [-5000, 5000]";
      if (a.dx !== undefined && (!isFiniteNum(a.dx) || a.dx < -5000 || a.dx > 5000)) {
        return "SCROLL.dx out of bounds [-5000, 5000]";
      }
      return null;
    }
    case "PRESS": {
      if (!hasOnlyKeys(a, ["type", "key"])) return "PRESS has unexpected properties";
      if (typeof a.key !== "string" || !ALLOWED_PRESS_KEYS.has(a.key)) {
        return `PRESS.key "${String(a.key)}" is not allowlisted`;
      }
      return null;
    }
    case "TYPE_INTO": {
      if (!hasOnlyKeys(a, ["type", "target", "text", "clear"])) return "TYPE_INTO has unexpected properties";
      if (typeof a.target !== "string" || a.target.length < 1 || a.target.length > MAX_TARGET_LEN) {
        return `TYPE_INTO.target must be 1..${MAX_TARGET_LEN} chars`;
      }
      if (typeof a.text !== "string" || a.text.length < 1 || a.text.length > MAX_TEXT_LEN) {
        return `TYPE_INTO.text must be 1..${MAX_TEXT_LEN} chars`;
      }
      if (a.clear !== undefined && typeof a.clear !== "boolean") return "TYPE_INTO.clear must be boolean";
      return null;
    }
    case "CLICK_TARGET": {
      if (!hasOnlyKeys(a, ["type", "target"])) return "CLICK_TARGET has unexpected properties";
      if (typeof a.target !== "string" || a.target.length < 1 || a.target.length > MAX_TARGET_LEN) {
        return `CLICK_TARGET.target must be 1..${MAX_TARGET_LEN} chars`;
      }
      return null;
    }
    case "SELECT_OPTION": {
      if (!hasOnlyKeys(a, ["type", "target", "value"])) return "SELECT_OPTION has unexpected properties";
      if (typeof a.target !== "string" || a.target.length < 1 || a.target.length > MAX_TARGET_LEN) {
        return `SELECT_OPTION.target must be 1..${MAX_TARGET_LEN} chars`;
      }
      if (typeof a.value !== "string" || a.value.length < 1 || a.value.length > MAX_TARGET_LEN) {
        return `SELECT_OPTION.value must be 1..${MAX_TARGET_LEN} chars`;
      }
      return null;
    }
    default:
      return `Unknown action type "${String(a.type)}"`;
  }
}

export function validatePlanActions(rawActions: unknown, viewport?: ViewportBounds): ValidationResult | ValidationError {
  if (!Array.isArray(rawActions)) return { ok: false, error: "Planner output actions must be an array" };
  if (rawActions.length > MAX_ACTIONS) {
    return { ok: false, error: `Planner returned ${rawActions.length} actions (max ${MAX_ACTIONS})` };
  }
  for (let i = 0; i < rawActions.length; i++) {
    const err = validateSingleAction(rawActions[i], viewport);
    if (err) return { ok: false, error: `Action[${i}]: ${err}` };
  }
  return { ok: true, actions: rawActions as Action[] };
}
