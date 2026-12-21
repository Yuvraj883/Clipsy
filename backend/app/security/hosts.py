from __future__ import annotations

import re
from urllib.parse import urlparse

_LOCAL_HOSTS = {"localhost", "127.0.0.1", "[::1]", "::1"}
_LABEL_RE = re.compile(r"^[a-z0-9-]+$")


def hostname_of(host_header: str | None) -> str:
    raw = (host_header or "").strip().lower()
    if raw.startswith("["):
        end = raw.find("]")
        return raw if end == -1 else raw[: end + 1]
    return re.sub(r":\d+$", "", raw)


def is_local_hostname(hostname: str) -> bool:
    return hostname.lower() in _LOCAL_HOSTS


def parse_allowed_hosts(value: str | None) -> list[str]:
    result: list[str] = []
    for entry in (value or "").split(","):
        cleaned = entry.strip().lower()
        if not cleaned:
            continue
        cleaned = re.sub(r"^https?://", "", cleaned)
        cleaned = re.sub(r"/.*$", "", cleaned)
        cleaned = re.sub(r":\d+$", "", cleaned)
        if cleaned:
            result.append(cleaned)
    return result


def allowed_hosts(raw_allowed: str, app_url: str, backend_url: str = "") -> list[str]:
    hosts = parse_allowed_hosts(raw_allowed)
    for url in (app_url, backend_url):
        if not url:
            continue
        try:
            parsed = urlparse(url)
            if parsed.hostname:
                hosts.append(parsed.hostname.lower())
        except Exception:
            pass
    return hosts


def _matches(pattern: str, hostname: str) -> bool:
    if pattern == hostname:
        return True
    if pattern.startswith("*."):
        suffix = pattern[1:]
        if not hostname.endswith(suffix):
            return False
        label = hostname[: -len(suffix)]
        return bool(_LABEL_RE.match(label))
    return False


def is_host_allowed(hostname: str, allowed: list[str]) -> bool:
    host = hostname.lower()
    if not host:
        return False
    if is_local_hostname(host):
        return True
    return any(_matches(pattern, host) for pattern in allowed)


def safe_next_path(value: str | None) -> str:
    if not value or not value.startswith("/") or value.startswith("//") or "\\" in value:
        return "/"
    return value

