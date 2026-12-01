from __future__ import annotations

import time
import uuid

from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware

from .config import Settings, get_settings
from .logging_setup import setup_logging
from .planner import PlannerBackend, create_planner_backend
from .schemas import PlanRequest, PlanResponse, validate_plan_against_schema
from .security import BodySizeLimitMiddleware, SlidingWindowRateLimiter, verify_api_key


def create_app(
    settings: Settings | None = None,
    planner_override: PlannerBackend | None = None,
) -> FastAPI:
    cfg = settings or get_settings()
    logger = setup_logging()
    limiter = SlidingWindowRateLimiter(max_requests=cfg.rate_limit_per_min, window_sec=60.0)
    planner = planner_override or create_planner_backend(cfg)

    app = FastAPI(title="Aethera AI Planner Backend", version="0.1.0")
    app.add_middleware(BodySizeLimitMiddleware, max_bytes=cfg.max_body_bytes)

    origins = [o.strip() for o in cfg.cors_origins.split(",") if o.strip()]
    if origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=origins,
            allow_methods=["POST", "GET"],
            allow_headers=["Content-Type", "X-API-Key", "Authorization"],
        )

    def auth_dep(request: Request) -> str:
        return verify_api_key(
            request=request,
            x_api_key=request.headers.get("x-api-key"),
            authorization=request.headers.get("authorization"),
            settings=cfg,
        )

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "provider": cfg.provider}

    @app.post("/plan", response_model=PlanResponse, response_model_exclude_none=True)
    def plan_endpoint(req: PlanRequest, client_id: str = Depends(auth_dep)) -> PlanResponse:
        req_id = uuid.uuid4().hex[:12]
        t0 = time.perf_counter()

        allowed, retry_after = limiter.check(client_id)
        if not allowed:
            logger.warning(
                "rate_limited",
                extra={"structured": {"request_id": req_id, "client": client_id, "status_code": 429}},
            )
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Rate limit exceeded",
                headers={"Retry-After": str(retry_after)},
            )

        try:
            result = planner.plan(req)
            validated = validate_plan_against_schema(
                result.model_dump(exclude_none=True),
                viewport=req.snapshot.viewport,
            )
        except Exception as exc:
            ms = round((time.perf_counter() - t0) * 1000, 1)
            logger.error(
                "plan_failed",
                extra={
                    "structured": {
                        "request_id": req_id,
                        "client": client_id,
                        "provider": cfg.provider,
                        "latency_ms": ms,
                        "status_code": 422,
                        "error_type": type(exc).__name__,
                    }
                },
            )
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))

        ms = round((time.perf_counter() - t0) * 1000, 1)
        logger.info(
            "plan_ok",
            extra={
                "structured": {
                    "request_id": req_id,
                    "client": client_id,
                    "provider": cfg.provider,
                    "node_count": len(req.snapshot.nodes),
                    "action_count": len(validated.actions),
                    "latency_ms": ms,
                    "status_code": 200,
                }
            },
        )
        return validated

    return app


app = create_app()
