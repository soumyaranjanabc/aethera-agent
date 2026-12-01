from __future__ import annotations

import json
import logging
import sys
from datetime import datetime, timezone
from typing import Any

# Fields that must NEVER appear in logs (no request bodies, instructions, DOM text, pixels, or secrets).
FORBIDDEN_LOG_KEYS = frozenset(
    {
        "body",
        "payload",
        "snapshot",
        "nodes",
        "instruction",
        "text",
        "imageDataUrl",
        "screenshot",
        "authorization",
        "x-api-key",
        "api_key",
    }
)


class SafeJsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry: dict[str, Any] = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
        }
        extra = getattr(record, "structured", None)
        if isinstance(extra, dict):
            for k, v in extra.items():
                if k.lower() in FORBIDDEN_LOG_KEYS:
                    entry[k] = "[REDACTED_FROM_LOG]"
                else:
                    entry[k] = v
        return json.dumps(entry, separators=(",", ":"))


def setup_logging(level: int = logging.INFO) -> logging.Logger:
    logger = logging.getLogger("aethera.backend")
    if not logger.handlers:
        handler = logging.StreamHandler(sys.stdout)
        handler.setFormatter(SafeJsonFormatter())
        logger.addHandler(handler)
    logger.setLevel(level)
    logger.propagate = False
    return logger
