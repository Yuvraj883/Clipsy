from __future__ import annotations

import time
from typing import Protocol

import httpx

from app.config import get_config

DEFAULT_CLAUDE_MODEL = "claude-sonnet-4-20250514"
DEFAULT_NVIDIA_MODEL = "moonshotai/kimi-k3.1-pro"


class JsonModel(Protocol):
    name: str

    def complete(self, prompt: str) -> str: ...


def ai_provider() -> str:
    cfg = get_config()
    if cfg.ai_provider == "claude":
        return "claude"
    if cfg.ai_provider == "nvidia":
        return "nvidia"
    if not cfg.ai_provider and cfg.nvidia_api_key:
        return "nvidia"
    return "ollama"


def ai_model_name(ollama_model_name: str = "") -> str:
    cfg = get_config()
    provider = ai_provider()
    if provider == "claude":
        return cfg.ai_model or DEFAULT_CLAUDE_MODEL
    if provider == "nvidia":
        return cfg.ai_model or DEFAULT_NVIDIA_MODEL
    return ollama_model_name or cfg.ollama_model


class OllamaModel:
    def __init__(self, base_url: str, model: str) -> None:
        self.base_url = base_url.rstrip("/")
        self.name = model

    def complete(self, prompt: str) -> str:
        with httpx.Client(timeout=180.0) as client:
            resp = client.post(
                f"{self.base_url}/api/generate",
                json={"model": self.name, "prompt": prompt, "stream": False, "format": "json"},
            )
            resp.raise_for_status()
            return str(resp.json().get("response") or "")


class NvidiaModel:
    def __init__(self, api_key: str, model: str, base_url: str) -> None:
        self.api_key = api_key
        self.name = model
        self.base_url = base_url.rstrip("/")

    def complete(self, prompt: str) -> str:
        headers = {"Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json"}
        payload = {
            "model": self.name,
            "messages": [
                {"role": "system", "content": "Return valid JSON only. No markdown fences."},
                {"role": "user", "content": prompt},
            ],
            "temperature": 0.2,
            "max_tokens": 4096,
        }
        last_err: Exception | None = None
        for attempt in range(3):
            try:
                with httpx.Client(timeout=120.0) as client:
                    resp = client.post(f"{self.base_url}/chat/completions", headers=headers, json=payload)
                    if resp.status_code in (429, 503):
                        time.sleep(2.0 * (attempt + 1))
                        last_err = RuntimeError(f"NVIDIA NIM returned {resp.status_code}")
                        continue
                    resp.raise_for_status()
                    data = resp.json()
                    return str(data["choices"][0]["message"]["content"] or "")
            except Exception as exc:
                last_err = exc
                time.sleep(1.5 * (attempt + 1))
        raise RuntimeError(f"NVIDIA NIM request failed: {last_err}")


class ClaudeModel:
    def __init__(self, api_key: str, model: str) -> None:
        self.api_key = api_key
        self.name = model

    def complete(self, prompt: str) -> str:
        import anthropic

        client = anthropic.Anthropic(api_key=self.api_key)
        message = client.messages.create(
            model=self.name,
            max_tokens=4096,
            messages=[{"role": "user", "content": prompt}],
        )
        text_parts = [block.text for block in message.content if getattr(block, "type", "") == "text"]
        return "\n".join(text_parts)


def list_ollama_models(base_url: str | None = None) -> list[str]:
    url = (base_url or get_config().ollama_base_url).rstrip("/")
    with httpx.Client(timeout=5.0) as client:
        resp = client.get(f"{url}/api/tags")
        resp.raise_for_status()
        models = resp.json().get("models") or []
        return [str(m["name"]) for m in models if m.get("name")]


def resolve_ranking_model(ollama_base_url: str, ollama_model_name: str) -> JsonModel | None:
    cfg = get_config()
    provider = ai_provider()
    if provider == "claude":
        if not cfg.anthropic_api_key:
            return None
        return ClaudeModel(cfg.anthropic_api_key, ai_model_name())
    if provider == "nvidia":
        if not cfg.nvidia_api_key:
            return None
        return NvidiaModel(cfg.nvidia_api_key, ai_model_name(), cfg.nvidia_base_url)
    try:
        list_ollama_models(ollama_base_url)
        return OllamaModel(ollama_base_url, ollama_model_name or cfg.ollama_model)
    except Exception:
        return None


def server_ai_summary(ollama_model_name: str = "") -> dict[str, object]:
    cfg = get_config()
    provider = ai_provider()
    configured = (
        bool(cfg.nvidia_api_key)
        if provider == "nvidia"
        else bool(cfg.anthropic_api_key)
        if provider == "claude"
        else True
    )
    return {
        "provider": provider,
        "model": ai_model_name(ollama_model_name),
        "configured": configured,
    }

