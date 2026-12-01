import { describe, it, expect } from "vitest";
import schema from "../../shared/action.schema.json";
import { validatePlanActions } from "../src/shared/actionValidator";

describe("actionValidator (shared action.schema.json)", () => {
  const vp = { w: 1280, h: 800 };

  it("matches shared/action.schema.json constraints", () => {
    expect(schema.properties.actions.maxItems).toBe(8);
    expect(schema.$defs.PressAction.properties.key.enum).toContain("Enter");
  });

  it("accepts valid actions within viewport bounds", () => {
    const res = validatePlanActions(
      [
        { type: "CLICK_TARGET", target: "Telemetry" },
        { type: "TYPE_INTO", target: "Search", text: "bus", clear: true },
        { type: "SELECT_OPTION", target: "Mission", value: "Chandrayaan" },
        { type: "CLICK", x: 100, y: 200 },
        { type: "SCROLL", dy: 400 },
        { type: "PRESS", key: "Enter" },
      ],
      vp
    );
    expect(res.ok).toBe(true);
  });

  it("rejects unknown action types, out-of-bounds coords, overlong text, and >8 steps", () => {
    expect(validatePlanActions([{ type: "EXEC_SCRIPT", code: "1" }], vp).ok).toBe(false);
    expect(validatePlanActions([{ type: "CLICK", x: 1500, y: 100 }], vp).ok).toBe(false);
    expect(validatePlanActions([{ type: "CLICK", x: -5, y: 100 }], vp).ok).toBe(false);
    expect(validatePlanActions([{ type: "TYPE", text: "x".repeat(501) }], vp).ok).toBe(false);
    expect(validatePlanActions([{ type: "PRESS", key: "Alt+F4" }], vp).ok).toBe(false);
    expect(validatePlanActions(Array(9).fill({ type: "CLICK_TARGET", target: "ok" }), vp).ok).toBe(false);
  });
});
