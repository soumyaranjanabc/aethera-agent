from __future__ import annotations

import jsonschema
import pytest

from app.schemas import Viewport, load_action_schema, validate_plan_against_schema


def test_valid_actions_match_shared_schema():
    schema = load_action_schema()
    vp = Viewport(w=1280, h=800, dpr=1.0)
    plan = {
        "actions": [
            {"type": "CLICK_TARGET", "target": "Telemetry"},
            {"type": "TYPE_INTO", "target": "Search", "text": "bus", "clear": True},
            {"type": "CLICK", "x": 120, "y": 240},
            {"type": "SCROLL", "dy": 400},
            {"type": "PRESS", "key": "Enter"},
        ],
        "summary": "Open telemetry and search for bus",
    }
    res = validate_plan_against_schema(plan, viewport=vp, schema=schema)
    assert len(res.actions) == 5


@pytest.mark.parametrize(
    "bad_plan",
    [
        {"actions": [{"type": "EVAL_JS", "code": "alert(1)"}]},
        {"actions": [{"type": "CLICK", "x": -10, "y": 50}]},
        {"actions": [{"type": "CLICK", "x": 100, "y": 200, "extra": "nope"}]},
        {"actions": [{"type": "TYPE", "text": ""}]},
        {"actions": [{"type": "PRESS", "key": "Alt+F4"}]},
        {"actions": [{"type": "CLICK_TARGET", "target": "ok"}] * 9},
    ],
)
def test_schema_rejects_malformed_actions(bad_plan):
    schema = load_action_schema()
    with pytest.raises((jsonschema.ValidationError, ValueError)):
        validate_plan_against_schema(bad_plan, viewport=Viewport(w=1280, h=800), schema=schema)


def test_viewport_bounds_rejects_out_of_screen_click():
    with pytest.raises(ValueError, match="outside viewport"):
        validate_plan_against_schema(
            {"actions": [{"type": "CLICK", "x": 1500, "y": 100}]},
            viewport=Viewport(w=1280, h=800),
        )
