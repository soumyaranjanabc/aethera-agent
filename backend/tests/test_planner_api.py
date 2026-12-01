from __future__ import annotations

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.schemas import PlanRequest, PlanResponse


class MalformedFakeBackend:
    def plan(self, req: PlanRequest) -> PlanResponse:
        # Construct an object that violates viewport bounds on purpose
        return PlanResponse.model_construct(actions=[{"type": "CLICK", "x": 9999, "y": 10}])


class DictMalformedBackend:
    def plan(self, req: PlanRequest):
        return {"actions": [{"type": "DROP_TABLE"}]}


def _req_body():
    return {
        "instruction": "open telemetry then search for bus",
        "snapshot": {
            "page": {"origin": "http://localhost:4173", "path": "/index.html", "title": "ISRO Mock"},
            "viewport": {"w": 1280, "h": 800, "dpr": 1.0},
            "nodes": [],
        },
        "history": [],
    }


def test_fake_llm_plans_two_step_task():
    app = create_app(Settings(provider="fake", require_api_key=True, api_keys="dev-key"))
    client = TestClient(app)
    res = client.post("/plan", json=_req_body(), headers={"X-API-Key": "dev-key"})
    assert res.status_code == 200
    data = res.json()
    assert data["actions"] == [
        {"type": "CLICK_TARGET", "target": "telemetry"},
        {"type": "TYPE_INTO", "target": "search", "text": "bus", "clear": True},
    ]


def test_fake_llm_summarizes_page_without_actions():
    app = create_app(Settings(provider="fake", require_api_key=True, api_keys="dev-key"))
    client = TestClient(app)
    body = _req_body()
    body["instruction"] = "summarize this page"
    res = client.post("/plan", json=body, headers={"X-API-Key": "dev-key"})
    assert res.status_code == 200
    data = res.json()
    assert data["actions"] == []
    assert data["done"] is True
    assert "ISRO Mock" in data["summary"]


def test_backend_rejects_malformed_llm_output():
    app = create_app(
        Settings(provider="fake", require_api_key=True, api_keys="dev-key"),
        planner_override=DictMalformedBackend(),
    )
    client = TestClient(app)
    res = client.post("/plan", json=_req_body(), headers={"X-API-Key": "dev-key"})
    assert res.status_code == 422
