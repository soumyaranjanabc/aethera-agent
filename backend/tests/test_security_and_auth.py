from __future__ import annotations

import logging

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


def _sample_body(instruction: str = "open telemetry then search for bus"):
    return {
        "instruction": instruction,
        "snapshot": {
            "page": {"origin": "http://localhost:4173", "path": "/index.html", "title": "ISRO Mock"},
            "viewport": {"w": 1280, "h": 800, "dpr": 1.0},
            "nodes": [
                {
                    "id": 1,
                    "tag": "button",
                    "role": "button",
                    "text": "Telemetry",
                    "rect": {"x": 20, "y": 20, "w": 100, "h": 32},
                    "interactive": True,
                    "sensitive": False,
                    "redactions": 0,
                }
            ],
        },
        "history": [],
    }


def test_auth_rejects_missing_and_invalid_keys():
    app = create_app(Settings(provider="fake", require_api_key=True, api_keys="secret-123"))
    client = TestClient(app)

    assert client.get("/health").status_code == 200
    assert client.post("/plan", json=_sample_body()).status_code == 401
    assert client.post("/plan", json=_sample_body(), headers={"X-API-Key": "wrong"}).status_code == 401

    ok = client.post("/plan", json=_sample_body(), headers={"Authorization": "Bearer secret-123"})
    assert ok.status_code == 200
    assert [a["type"] for a in ok.json()["actions"]] == ["CLICK_TARGET", "TYPE_INTO"]


def test_rate_limit_and_body_size_limit():
    app = create_app(
        Settings(
            provider="fake",
            require_api_key=True,
            api_keys="k1",
            rate_limit_per_min=2,
            max_body_bytes=1024,
        )
    )
    client = TestClient(app)
    headers = {"X-API-Key": "k1"}

    assert client.post("/plan", json=_sample_body(), headers=headers).status_code == 200
    assert client.post("/plan", json=_sample_body(), headers=headers).status_code == 200
    r3 = client.post("/plan", json=_sample_body(), headers=headers)
    assert r3.status_code == 429
    assert "Retry-After" in r3.headers

    oversized = _sample_body(instruction="a" * 400)
    oversized["snapshot"]["nodes"] = oversized["snapshot"]["nodes"] * 10
    r4 = client.post("/plan", json=oversized, headers=headers)
    assert r4.status_code == 413


def test_structured_logs_never_contain_request_body_or_secrets(caplog):
    app = create_app(Settings(provider="fake", require_api_key=True, api_keys="super-secret-api-key"))
    client = TestClient(app)
    caplog.set_level(logging.INFO, logger="aethera.backend")

    body = _sample_body("click Telemetry")
    body["snapshot"]["nodes"][0]["text"] = "UNIQUE_MARKER_TEXT_9911"
    res = client.post("/plan", json=body, headers={"X-API-Key": "super-secret-api-key"})
    assert res.status_code == 200

    joined = "\n".join(rec.getMessage() + str(getattr(rec, "structured", "")) for rec in caplog.records)
    assert "UNIQUE_MARKER_TEXT_9911" not in joined
    assert "click Telemetry" not in joined
    assert "super-secret-api-key" not in joined


def test_rejects_raw_image_data_url_in_payload():
    app = create_app(Settings(provider="fake", require_api_key=True, api_keys="k1"))
    client = TestClient(app)
    body = _sample_body()
    body["snapshot"]["nodes"][0]["text"] = "data:image/png;base64,iVBORw0KGgo="
    res = client.post("/plan", json=body, headers={"X-API-Key": "k1"})
    assert res.status_code == 422

    body2 = _sample_body()
    body2["imageDataUrl"] = "data:image/png;base64,AAAA"
    res2 = client.post("/plan", json=body2, headers={"X-API-Key": "k1"})
    assert res2.status_code == 422
