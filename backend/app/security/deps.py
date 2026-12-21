from __future__ import annotations

from urllib.parse import urlparse

from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from app.config import get_config
from app.db import get_db
from app.models import User
from app.security.hosts import hostname_of, is_local_hostname
from app.security.session import SESSION_COOKIE, SESSION_TTL_SECONDS, verify_session


def is_https(request: Request) -> bool:
    forwarded = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
    return forwarded == "https" or request.url.scheme == "https"


def set_session_cookie(response: Response, request: Request, token: str) -> None:
    response.set_cookie(
        key=SESSION_COOKIE,
        value=token,
        max_age=SESSION_TTL_SECONDS,
        path="/",
        httponly=True,
        samesite="lax",
        secure=is_https(request),
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(key=SESSION_COOKIE, path="/", httponly=True, samesite="lax")


def is_direct_local_request(request: Request) -> bool:
    if not is_local_hostname(hostname_of(request.headers.get("host"))):
        return False
    if request.headers.get("cf-connecting-ip") or request.headers.get("cf-ray"):
        return False
    return True


def require_same_origin(request: Request) -> None:
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    origin = request.headers.get("origin")
    if not origin:
        return
    cfg = get_config()
    origin_norm = origin.rstrip("/")
    if origin_norm in cfg.frontend_origins or origin_norm == cfg.backend_url:
        return
    parsed = urlparse(origin_norm)
    host = hostname_of(request.headers.get("host"))
    if parsed.hostname and (parsed.hostname.lower() == host or is_local_hostname(parsed.hostname)):
        return
    raise HTTPException(status_code=403, detail="Cross-origin request rejected.")


def get_optional_user(request: Request, db: Session = Depends(get_db)) -> User | None:
    cfg = get_config()
    token = request.cookies.get(SESSION_COOKIE)
    if not token or len(cfg.session_secret) < 16:
        return None
    verified = verify_session(token, cfg.session_secret)
    if not verified:
        return None
    return db.get(User, verified["userId"])


def require_user(request: Request, db: Session = Depends(get_db)) -> User:
    require_same_origin(request)
    cfg = get_config()
    if len(cfg.session_secret) < 16:
        raise HTTPException(status_code=503, detail="SESSION_SECRET is missing or shorter than 16 characters.")
    user = get_optional_user(request, db)
    if not user:
        raise HTTPException(status_code=401, detail="Sign in first.")
    return user


def require_admin(user: User = Depends(require_user)) -> User:
    if user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin access required.")
    return user

