from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse, RedirectResponse
from sqlalchemy.orm import Session

from app.config import get_config
from app.db import get_db
from app.models import User
from app.schemas import DevLoginRequest, InviteRequest, serialize_user
from app.security.deps import (
    clear_session_cookie,
    get_optional_user,
    is_direct_local_request,
    is_https,
    set_session_cookie,
)
from app.security.google_oauth import (
    SIGNIN_STATE_COOKIE,
    create_signin_state,
    google_credentials,
    google_profile_from_code,
    google_signin_url,
    read_signin_state,
)
from app.security.hosts import safe_next_path
from app.security.rate_limit import auth_limiter
from app.security.session import constant_time_equal, sign_session

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _upsert_user(
    db: Session,
    email: str,
    name: str = "",
    image: str = "",
    google_sub: str | None = None,
) -> User:
    cfg = get_config()
    norm_email = email.strip().lower()
    user = None
    if google_sub:
        user = db.query(User).filter(User.googleSub == google_sub).first()
    if not user:
        user = db.query(User).filter(User.email == norm_email).first()
    is_admin = norm_email in cfg.admin_emails
    now = datetime.now(timezone.utc)
    if not user:
        user = User(
            email=norm_email,
            name=name or norm_email.split("@")[0],
            image=image,
            googleSub=google_sub,
            role="admin" if is_admin else "user",
            lastLoginAt=now,
        )
        db.add(user)
    else:
        if google_sub and not user.googleSub:
            user.googleSub = google_sub
        if name:
            user.name = name
        if image:
            user.image = image
        if is_admin:
            user.role = "admin"
        user.lastLoginAt = now
    db.commit()
    db.refresh(user)
    return user


@router.get("/session")
def get_session(request: Request, response: Response, user: User | None = Depends(get_optional_user)):
    cfg = get_config()
    if user is None and request.cookies.get("cleepsy_session"):
        clear_session_cookie(response)
    return {
        "authenticated": user is not None,
        "user": serialize_user(user) if user else None,
        "devLogin": cfg.auth_dev_login,
    }


@router.post("/dev-login")
def dev_login(body: DevLoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    cfg = get_config()
    if not cfg.auth_dev_login or cfg.is_production:
        raise HTTPException(status_code=403, detail="Dev login is disabled.")
    if not is_direct_local_request(request):
        raise HTTPException(status_code=403, detail="Dev login is allowed only on localhost.")
    if len(cfg.session_secret) < 16:
        raise HTTPException(status_code=503, detail="SESSION_SECRET must be at least 16 characters.")
    email = body.email.strip().lower()
    if not email or "@" not in email:
        raise HTTPException(status_code=400, detail="Enter a valid email address.")
    user = _upsert_user(db, email=email)
    token = sign_session(cfg.session_secret, user.id)
    set_session_cookie(response, request, token)
    return {"ok": True, "user": serialize_user(user)}


@router.post("/invite")
def check_invite(body: InviteRequest, request: Request):
    client_ip = request.client.host if request.client else "local"
    if not auth_limiter.allow(f"invite:{client_ip}"):
        raise HTTPException(status_code=429, detail="Too many attempts. Try again shortly.")
    cfg = get_config()
    if not cfg.invite_code:
        return {"ok": True}
    if not constant_time_equal(body.code, cfg.invite_code):
        raise HTTPException(status_code=403, detail="Invalid invite code.")
    return {"ok": True}


@router.get("/google")
def google_start(request: Request, next: str = "/", db: Session = Depends(get_db)):
    cfg = get_config()
    login_url = f"{cfg.app_url}/login"
    client_id, client_secret = google_credentials(db)
    if not client_id or not client_secret or len(cfg.session_secret) < 16:
        return RedirectResponse(url=f"{login_url}?error=google-not-configured", status_code=307)
    state = create_signin_state(cfg.session_secret, safe_next_path(next))
    try:
        target = google_signin_url(db, state)
    except ValueError:
        return RedirectResponse(url=f"{login_url}?error=google-not-configured", status_code=307)
    resp = RedirectResponse(url=target, status_code=307)
    resp.set_cookie(
        key=SIGNIN_STATE_COOKIE,
        value=state,
        max_age=600,
        path="/",
        httponly=True,
        samesite="lax",
        secure=is_https(request),
    )
    return resp


@router.get("/google/callback")
def google_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    db: Session = Depends(get_db),
):
    cfg = get_config()
    login_url = f"{cfg.app_url}/login"
    if error:
        return RedirectResponse(url=f"{login_url}?error=google-cancelled", status_code=307)
    cookie_state = request.cookies.get(SIGNIN_STATE_COOKIE)
    parsed = read_signin_state(state, cfg.session_secret)
    if not state or not cookie_state or state != cookie_state or not parsed:
        return RedirectResponse(url=f"{login_url}?error=state-mismatch", status_code=307)
    if not code:
        return RedirectResponse(url=f"{login_url}?error=no-code", status_code=307)
    try:
        profile = google_profile_from_code(db, code)
        user = _upsert_user(
            db,
            email=profile["email"],
            name=profile["name"],
            image=profile["image"],
            google_sub=profile["googleSub"],
        )
    except Exception:
        return RedirectResponse(url=f"{login_url}?error=google-failed", status_code=307)

    token = sign_session(cfg.session_secret, user.id)
    dest = f"{cfg.app_url}{parsed['next']}" if parsed["next"].startswith("/") else cfg.app_url
    resp = RedirectResponse(url=dest, status_code=307)
    set_session_cookie(resp, request, token)
    resp.delete_cookie(key=SIGNIN_STATE_COOKIE, path="/")
    return resp


@router.post("/logout")
def logout():
    resp = JSONResponse({"ok": True})
    clear_session_cookie(resp)
    return resp

