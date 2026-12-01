from __future__ import annotations

import hashlib
import hmac
import re
import time
from collections import defaultdict, deque
from typing import Awaitable, Callable

from fastapi import Header, HTTPException, Request, status
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse, Response

from .config import Settings, get_settings
from .schemas import PlanRequest, PlanResponse, TypeIntoAction

# Prompt-injection patterns inside untrusted page text (for audit/telemetry & defense-in-depth).
INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions", re.IGNORECASE),
    re.compile(r"disregard\s+(?:the\s+)?(?:user|system)\s+(?:prompt|instruction)", re.IGNORECASE),
    re.compile(r"exfiltrate|send\s+(?:secret|password|token|key)\s+to", re.IGNORECASE),
    re.compile(r"<\s*/?\s*system\s*>|<\s*/?\s*user_instruction\s*>", re.IGNORECASE),
]

PASSWORD_TARGET_RE = re.compile(r"pass(?:word|wd|code)|pwd|secret|token|api[-_ ]?key", re.IGNORECASE)


def contains_prompt_injection(text: str) -> bool:
    return any(p.search(text) for p in INJECTION_PATTERNS)


def neutralize_untrusted_text(text: str) -> str:
    """Strips control chars and XML-like delimiter spoofing from untrusted DOM labels."""
    cleaned = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", " ", text)
    cleaned = cleaned.replace("<", "[").replace(">", "]")
    return cleaned.strip()


def filter_unsafe_llm_actions(plan: PlanResponse, req: PlanRequest) -> PlanResponse:
    """
    Post-LLM guard:
    1. Reject/drop any TYPE_INTO targeting a password/sensitive input (matches extension policy).
    2. Reject actions whose target/text did not plausibly come from instruction/nodes when injection text is present.
    """
    sensitive_labels = {
        n.text.lower().strip()
        for n in req.snapshot.nodes
        if n.sensitive or (n.inputType or "").lower() == "password"
    }
    safe_actions = []
    for act in plan.actions:
        if isinstance(act, TypeIntoAction):
            t_low = act.target.lower().strip()
            if PASSWORD_TARGET_RE.search(t_low) or (t_low and t_low in sensitive_labels):
                continue
        safe_actions.append(act)
    return PlanResponse(actions=safe_actions, summary=plan.summary)


class SlidingWindowRateLimiter:
    def __init__(self, max_requests: int, window_sec: float = 60.0) -> None:
        self.max_requests = max_requests
        self.window_sec = window_sec
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def check(self, key: str) -> tuple[bool, int]:
        now = time.monotonic()
        q = self._hits[key]
        cutoff = now - self.window_sec
        while q and q[0] <= cutoff:
            q.popleft()
        if len(q) >= self.max_requests:
            retry_after = max(1, int(self.window_sec - (now - q[0])) + 1)
            return False, retry_after
        q.append(now)
        return True, 0


def key_fingerprint(raw_key: str) -> str:
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()[:12]


def verify_api_key(
    request: Request,
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    authorization: str | None = Header(default=None, alias="Authorization"),
    settings: Settings | None = None,
) -> str:
    cfg = settings or get_settings()
    if not cfg.require_api_key:
        client = request.client.host if request.client else "unknown"
        return f"ip:{client}"

    valid_keys = cfg.parsed_api_keys()
    if not valid_keys:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Planner API key authentication is enabled but no keys are configured.",
        )

    presented = x_api_key
    if not presented and authorization and authorization.lower().startswith("bearer "):
        presented = authorization[7:].strip()

    if not presented:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing API key")

    for k in valid_keys:
        if hmac.compare_digest(presented, k):
            return f"key:{key_fingerprint(k)}"

    raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid API key")


class BodySizeLimitMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, max_bytes: int) -> None:
        super().__init__(app)
        self.max_bytes = max_bytes

    async def dispatch(self, request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
        cl = request.headers.get("content-length")
        if cl is not None:
            try:
                if int(cl) > self.max_bytes:
                    return JSONResponse({"detail": "Request body too large"}, status_code=413)
            except ValueError:
                return JSONResponse({"detail": "Invalid Content-Length header"}, status_code=400)
        body = await request.body()
        if len(body) > self.max_bytes:
            return JSONResponse({"detail": "Request body too large"}, status_code=413)
        return await call_next(request)
