from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="AETHERA_", extra="ignore")

    provider: Literal["fake", "openai", "ollama", "vllm"] = "fake"
    require_api_key: bool = True
    api_keys: str = ""
    rate_limit_per_min: int = 60
    max_body_bytes: int = 131072
    max_steps: int = 8
    llm_timeout_sec: float = 15.0

    # Cloud OpenAI-compatible provider
    openai_api_key: str = ""
    openai_base_url: str = ""
    openai_model: str = "gpt-4o-mini"

    # On-prem Ollama
    ollama_base_url: str = "http://localhost:11434"
    ollama_model: str = "llama3.1:8b"

    # On-prem vLLM (OpenAI-compatible)
    vllm_base_url: str = "http://localhost:8001/v1"
    vllm_api_key: str = "EMPTY"
    vllm_model: str = "meta-llama/Meta-Llama-3.1-8B-Instruct"

    # CORS (restrictive; background script requests usually bypass CORS, local tools may use it)
    cors_origins: str = ""

    def parsed_api_keys(self) -> list[str]:
        return [k.strip() for k in self.api_keys.split(",") if k.strip()]

    def schema_path(self) -> Path:
        env_path = os.environ.get("AETHERA_ACTION_SCHEMA")
        if env_path:
            return Path(env_path)
        here = Path(__file__).resolve()
        for parent in here.parents:
            candidate = parent / "shared" / "action.schema.json"
            if candidate.exists():
                return candidate
        return Path("/app/shared/action.schema.json")


@lru_cache
def get_settings() -> Settings:
    return Settings()
