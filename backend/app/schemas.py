from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Any, Literal, Union

import jsonschema
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .config import get_settings

DATA_IMAGE_RE = re.compile(r"data:image/", re.IGNORECASE)


@lru_cache
def load_action_schema(path: Path | None = None) -> dict[str, Any]:
    target = path or get_settings().schema_path()
    with target.open("r", encoding="utf-8") as fh:
        return json.load(fh)


class Rect(BaseModel):
    model_config = ConfigDict(extra="forbid")
    x: float = Field(ge=-10000, le=20000)
    y: float = Field(ge=-10000, le=20000)
    w: float = Field(ge=0, le=20000)
    h: float = Field(ge=0, le=20000)


class PageMeta(BaseModel):
    model_config = ConfigDict(extra="forbid")
    origin: str = Field(max_length=256)
    path: str = Field(max_length=512)
    title: str = Field(max_length=200)


class Viewport(BaseModel):
    model_config = ConfigDict(extra="forbid")
    w: int = Field(ge=100, le=10000)
    h: int = Field(ge=100, le=10000)
    dpr: float = Field(default=1.0, ge=0.5, le=6.0)


class LayoutNode(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: int = Field(ge=1)
    tag: str = Field(max_length=40)
    role: str = Field(max_length=40)
    inputType: str | None = Field(default=None, max_length=40)
    text: str = Field(max_length=200)
    rect: Rect
    interactive: bool
    sensitive: bool
    redactions: int = Field(default=0, ge=0)

    @field_validator("text")
    @classmethod
    def reject_image_urls(cls, v: str) -> str:
        if DATA_IMAGE_RE.search(v):
            raise ValueError("Image data URLs are forbidden in sanitized layout nodes")
        return v


class SanitizedSnapshotPayload(BaseModel):
    """Minimal sanitized layout sent to planner: no pixels, no maskRects, no raw values."""

    model_config = ConfigDict(extra="forbid")
    page: PageMeta
    viewport: Viewport
    nodes: list[LayoutNode] = Field(max_length=1500)


class StepHistoryItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action_type: str = Field(max_length=32)
    target: str | None = Field(default=None, max_length=120)
    ok: bool


class PlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    instruction: str = Field(min_length=1, max_length=500)
    snapshot: SanitizedSnapshotPayload
    history: list[StepHistoryItem] = Field(default_factory=list, max_length=20)

    @field_validator("instruction")
    @classmethod
    def no_image_data_in_instruction(cls, v: str) -> str:
        if DATA_IMAGE_RE.search(v):
            raise ValueError("Image data URLs are forbidden in instruction")
        return v


class ClickAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["CLICK"]
    x: float = Field(ge=0, le=10000)
    y: float = Field(ge=0, le=10000)


class TypeAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["TYPE"]
    text: str = Field(min_length=1, max_length=500)
    x: float | None = Field(default=None, ge=0, le=10000)
    y: float | None = Field(default=None, ge=0, le=10000)


class ScrollAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["SCROLL"]
    dy: float = Field(ge=-5000, le=5000)
    dx: float | None = Field(default=None, ge=-5000, le=5000)


class PressAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["PRESS"]
    key: Literal["Enter", "Escape", "Tab", "ArrowDown", "ArrowUp", "Backspace", "Space"]


class TypeIntoAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["TYPE_INTO"]
    target: str = Field(min_length=1, max_length=120)
    text: str = Field(min_length=1, max_length=500)
    clear: bool | None = None


class ClickTargetAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["CLICK_TARGET"]
    target: str = Field(min_length=1, max_length=120)


class SelectOptionAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["SELECT_OPTION"]
    target: str = Field(min_length=1, max_length=120)
    value: str = Field(min_length=1, max_length=120)


Action = Annotated[
    Union[ClickAction, TypeAction, ScrollAction, PressAction, TypeIntoAction, ClickTargetAction, SelectOptionAction],
    Field(discriminator="type"),
]


class PlanResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    actions: list[Action] = Field(min_length=0, max_length=8)
    summary: str | None = Field(default=None, max_length=1500)
    done: bool | None = None

    @model_validator(mode="after")
    def strip_none_optional_fields_check(self) -> "PlanResponse":
        return self


def validate_plan_against_schema(
    raw_plan: dict[str, Any],
    viewport: Viewport | None = None,
    schema: dict[str, Any] | None = None,
) -> PlanResponse:
    """Validates a planner output dict against shared/action.schema.json and viewport bounds."""
    resolved_schema = schema or load_action_schema()
    jsonschema.validate(instance=raw_plan, schema=resolved_schema)
    parsed = PlanResponse.model_validate(raw_plan)
    if viewport is not None:
        for act in parsed.actions:
            if isinstance(act, (ClickAction, TypeAction)):
                if act.x is not None and (act.x < 0 or act.x > viewport.w):
                    raise ValueError(f"Action x={act.x} outside viewport width {viewport.w}")
                if act.y is not None and (act.y < 0 or act.y > viewport.h):
                    raise ValueError(f"Action y={act.y} outside viewport height {viewport.h}")
    return parsed
