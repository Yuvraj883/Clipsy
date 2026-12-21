from __future__ import annotations

import hashlib
import hmac
import math
import time
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.config import PRICING, get_config
from app.models import SourceVideo, UsageEvent, User
from app.schemas import iso
from app.security.session import constant_time_equal

HACK_UNLIMITED_STATUS = "unlimited"
_payu_token_cache: dict[str, Any] = {"key": "", "token": "", "expires": 0.0}


def payu_enabled() -> bool:
    cfg = get_config()
    return bool(cfg.payu_client_id and cfg.payu_client_secret and cfg.payu_merchant_id)


def stripe_enabled() -> bool:
    return bool(get_config().stripe_secret_key)


def billing_enabled() -> bool:
    return stripe_enabled() or payu_enabled()


def active_payment_provider() -> str | None:
    cfg = get_config()
    if cfg.payment_provider == "payu" and payu_enabled():
        return "payu"
    if cfg.payment_provider == "stripe" and stripe_enabled():
        return "stripe"
    if payu_enabled():
        return "payu"
    if stripe_enabled():
        return "stripe"
    return None


def payu_pro_amount_inr() -> int:
    raw = get_config().payu_pro_amount_inr
    try:
        val = int(round(float(raw)))
        return val if val > 0 else PRICING["proMonthlyInr"]
    except ValueError:
        return PRICING["proMonthlyInr"]


def plan_enforcement_enabled() -> bool:
    cfg = get_config()
    return billing_enabled() or cfg.is_production or cfg.enforce_free_limit


def verify_hack_code(given: str | None) -> bool:
    return constant_time_equal(given, get_config().hack_code)


def effective_plan(user: User, now: datetime | None = None) -> str:
    ref = now or datetime.now(timezone.utc)
    if user.role == "admin" or user.subscriptionStatus == HACK_UNLIMITED_STATUS:
        return "unlimited"
    if not plan_enforcement_enabled():
        return "unlimited"
    if user.subscriptionStatus in ("active", "trialing"):
        if not user.stripeSubscriptionId and user.currentPeriodEnd and user.currentPeriodEnd <= ref:
            return "free"
        return "pro"
    if user.subscriptionStatus == "past_due" and user.currentPeriodEnd and user.currentPeriodEnd > ref:
        return "pro"
    return "free"


def minutes_for(duration_sec: float) -> int:
    return max(1, int(math.ceil(max(0.0, duration_sec) / 60.0)))


def usage_summary(db: Session, user_id: str) -> dict[str, Any]:
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")
    plan = effective_plan(user)

    min_q = db.query(func.coalesce(func.sum(UsageEvent.amount), 0.0)).filter(
        UsageEvent.userId == user_id,
        UsageEvent.kind == "source_minutes",
        UsageEvent.plan == plan,
    )
    if plan == "pro" and user.currentPeriodStart:
        min_q = min_q.filter(UsageEvent.createdAt >= user.currentPeriodStart)
    minutes_used = float(min_q.scalar() or 0.0)

    reels_used = (
        db.query(func.count(UsageEvent.id))
        .filter(UsageEvent.userId == user_id, UsageEvent.kind == "reel", UsageEvent.plan == plan)
        .scalar()
        or 0
    )

    if plan == "free":
        charged_rows = (
            db.query(UsageEvent.sourceVideoId)
            .filter(UsageEvent.userId == user_id, UsageEvent.kind == "source_minutes", UsageEvent.plan == "free")
            .all()
        )
        charged_ids = {r[0] for r in charged_rows if r[0]}
        in_flight = (
            db.query(SourceVideo.id)
            .filter(
                SourceVideo.userId == user_id,
                SourceVideo.status.in_(["uploading", "imported", "downloading", "processing"]),
            )
            .all()
        )
        unbilled = sum(1 for r in in_flight if r[0] not in charged_ids)
        videos_used = len(charged_ids) + unbilled
        video_limit: int | None = PRICING["freeVideos"]
        minute_limit: int | None = PRICING["freeSourceMinutes"]
        reel_limit: int | None = PRICING["freeReels"]
    elif plan == "pro":
        videos_used = (
            db.query(func.count(SourceVideo.id))
            .filter(SourceVideo.userId == user_id, SourceVideo.status != "failed")
            .scalar()
            or 0
        )
        video_limit = None
        minute_limit = PRICING["proSourceMinutes"]
        reel_limit = None
    else:
        videos_used = (
            db.query(func.count(SourceVideo.id))
            .filter(SourceVideo.userId == user_id, SourceVideo.status != "failed")
            .scalar()
            or 0
        )
        video_limit = None
        minute_limit = None
        reel_limit = None

    return {
        "plan": plan,
        "billingEnabled": billing_enabled(),
        "paymentProvider": active_payment_provider(),
        "proAmountInr": payu_pro_amount_inr(),
        "subscription": {
            "status": user.subscriptionStatus,
            "periodStart": iso(user.currentPeriodStart) if plan == "pro" else None,
            "periodEnd": iso(user.currentPeriodEnd) if plan == "pro" else None,
        },
        "videos": {
            "used": videos_used,
            "limit": video_limit,
            "remaining": None if video_limit is None else max(0, video_limit - videos_used),
        },
        "sourceMinutes": {
            "used": minutes_used,
            "limit": minute_limit,
            "remaining": None if minute_limit is None else max(0.0, minute_limit - minutes_used),
        },
        "reels": {
            "used": int(reels_used),
            "limit": reel_limit,
            "remaining": None if reel_limit is None else max(0, reel_limit - int(reels_used)),
        },
    }


def assert_can_start_source(db: Session, user_id: str) -> dict[str, Any]:
    summary = usage_summary(db, user_id)
    if summary["videos"]["remaining"] is not None and summary["videos"]["remaining"] <= 0:
        raise HTTPException(
            status_code=402,
            detail=f"You've used your {PRICING['freeVideos']} free video. Upgrade to Pro or apply a hack code for unlimited access.",
        )
    if summary["sourceMinutes"]["remaining"] is not None and summary["sourceMinutes"]["remaining"] <= 0:
        raise HTTPException(
            status_code=402,
            detail=f"You've used all {summary['sourceMinutes']['limit']} source minutes. Upgrade to Pro to continue.",
        )
    return summary


def charge_source_minutes(db: Session, user_id: str, source_video_id: str, duration_sec: float) -> None:
    existing = (
        db.query(UsageEvent)
        .filter(UsageEvent.kind == "source_minutes", UsageEvent.sourceVideoId == source_video_id)
        .first()
    )
    if existing:
        return
    summary = usage_summary(db, user_id)
    needed = minutes_for(duration_sec)
    rem = summary["sourceMinutes"]["remaining"]
    if rem is not None and needed > rem:
        raise ValueError(f"This video is {needed} minutes long and you have {int(rem)} minutes remaining.")
    db.add(UsageEvent(userId=user_id, kind="source_minutes", amount=float(needed), plan=summary["plan"], sourceVideoId=source_video_id))
    db.commit()


def can_render_reel(db: Session, user_id: str, clip_id: str) -> tuple[bool, str]:
    existing = db.query(UsageEvent).filter(UsageEvent.kind == "reel", UsageEvent.clipId == clip_id).first()
    if existing:
        return True, ""
    summary = usage_summary(db, user_id)
    rem = summary["reels"]["remaining"]
    if rem is None or rem > 0:
        return True, ""
    return False, f"The free plan includes {PRICING['freeReels']} reel, and it's used. Upgrade to Pro or apply a hack code."


def reserve_reel(db: Session, user_id: str, clip_id: str) -> None:
    existing = db.query(UsageEvent).filter(UsageEvent.kind == "reel", UsageEvent.clipId == clip_id).first()
    if existing:
        return
    summary = usage_summary(db, user_id)
    rem = summary["reels"]["remaining"]
    if rem is not None and rem <= 0:
        raise ValueError(f"The free plan includes {PRICING['freeReels']} reel, and it's used.")
    db.add(UsageEvent(userId=user_id, kind="reel", amount=1.0, plan=summary["plan"], clipId=clip_id))
    db.commit()


def refund_usage(db: Session, source_video_id: str | None = None, clip_id: str | None = None) -> None:
    if source_video_id:
        db.query(UsageEvent).filter(UsageEvent.kind == "source_minutes", UsageEvent.sourceVideoId == source_video_id).delete()
    if clip_id:
        db.query(UsageEvent).filter(UsageEvent.kind == "reel", UsageEvent.clipId == clip_id).delete()
    db.commit()


def payu_endpoints() -> dict[str, str]:
    if get_config().payu_env == "live":
        return {
            "oauthUrl": "https://accounts.payu.in/oauth/token",
            "oneApiBase": "https://oneapi.payu.in",
        }
    return {
        "oauthUrl": "https://uat-accounts.payu.in/oauth/token",
        "oneApiBase": "https://uatoneapi.payu.in",
    }


def _payu_secret() -> str:
    cfg = get_config()
    secret = (cfg.session_secret or cfg.token_encryption_key).strip()
    if len(secret) < 16:
        raise HTTPException(status_code=503, detail="SESSION_SECRET is missing on this server.")
    return secret


def sign_payu_callback(user_id: str, invoice_number: str) -> str:
    import base64

    mac = hmac.new(_payu_secret().encode("utf-8"), f"payu.v1.{user_id}.{invoice_number}".encode("utf-8"), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(mac).rstrip(b"=").decode("ascii")


def verify_payu_callback(sig: str | None, user_id: str | None, invoice_number: str | None) -> bool:
    if not sig or not user_id or not invoice_number:
        return False
    return hmac.compare_digest(sign_payu_callback(user_id, invoice_number), sig)


def payu_request_hash(params: dict[str, str], salt: str) -> str:
    seq = [
        params.get("key", ""),
        params.get("txnid", ""),
        params.get("amount", ""),
        params.get("productinfo", ""),
        params.get("firstname", ""),
        params.get("email", ""),
        params.get("udf1", ""),
        params.get("udf2", ""),
        params.get("udf3", ""),
        params.get("udf4", ""),
        params.get("udf5", ""),
        "", "", "", "", "",
        salt,
    ]
    return hashlib.sha512("|".join(seq).encode("utf-8")).hexdigest().lower()


def verify_payu_response_hash(params: dict[str, str], salt: str, given_hash: str) -> bool:
    if not salt or not given_hash:
        return False
    seq = [
        salt,
        params.get("status", ""),
        "", "", "", "", "",
        params.get("udf5", ""),
        params.get("udf4", ""),
        params.get("udf3", ""),
        params.get("udf2", ""),
        params.get("udf1", ""),
        params.get("email", ""),
        params.get("firstname", ""),
        params.get("productinfo", ""),
        params.get("amount", ""),
        params.get("txnid", ""),
        params.get("key", ""),
    ]
    expected = hashlib.sha512("|".join(seq).encode("utf-8")).hexdigest().lower()
    return hmac.compare_digest(expected, given_hash.strip().lower())


def _get_payu_token() -> str:
    cfg = get_config()
    cache_key = f"{cfg.payu_env}:{cfg.payu_client_id}"
    now = time.time()
    if _payu_token_cache["key"] == cache_key and _payu_token_cache["expires"] > now + 60:
        return str(_payu_token_cache["token"])
    ep = payu_endpoints()
    with httpx.Client(timeout=20.0) as client:
        resp = client.post(
            ep["oauthUrl"],
            data={
                "grant_type": "client_credentials",
                "client_id": cfg.payu_client_id,
                "client_secret": cfg.payu_client_secret,
                "scope": "create_payment_links read_payment_links",
            },
        )
        resp.raise_for_status()
        data = resp.json()
    token = str(data.get("access_token") or "")
    ttl = float(data.get("expires_in") or 3600)
    _payu_token_cache.update({"key": cache_key, "token": token, "expires": now + ttl})
    return token


def create_payu_payment_link(user: User) -> str:
    cfg = get_config()
    amount = payu_pro_amount_inr()
    invoice = f"clp{user.id[-6:]}{int(time.time())}"
    sig = sign_payu_callback(user.id, invoice)
    callback = f"{cfg.backend_url}/api/billing/payu/callback?userId={user.id}&inv={invoice}&sig={sig}"
    token = _get_payu_token()
    ep = payu_endpoints()
    payload = {
        "subAmount": amount,
        "isPartialPaymentAllowed": False,
        "description": f"Cleepsy Pro (30 days · {PRICING['proSourceMinutes']} min)",
        "source": "API",
        "invoiceNumber": invoice,
        "customer": {"name": user.name or user.email.split("@")[0], "email": user.email},
        "successURL": callback,
        "failureURL": callback,
        "udf": {"udf1": user.id},
    }
    headers = {
        "Authorization": f"Bearer {token}",
        "merchantId": cfg.payu_merchant_id,
        "Content-Type": "application/json",
    }
    with httpx.Client(timeout=20.0) as client:
        resp = client.post(f"{ep['oneApiBase']}/payment-links", headers=headers, json=payload)
        resp.raise_for_status()
        data = resp.json()
    url = str((data.get("result") or {}).get("paymentLink") or "")
    if not url:
        raise HTTPException(status_code=502, detail="PayU did not return a payment link.")
    return url


def activate_pro_30_days(db: Session, user_id: str) -> None:
    user = db.get(User, user_id)
    if not user:
        return
    now = datetime.now(timezone.utc)
    user.subscriptionStatus = "active"
    user.currentPeriodStart = now
    user.currentPeriodEnd = now + timedelta(days=30)
    user.cancelAtPeriodEnd = False
    db.commit()


def create_stripe_checkout_url(db: Session, user: User) -> str:
    import stripe

    cfg = get_config()
    if not cfg.stripe_secret_key or not cfg.stripe_price_pro:
        raise HTTPException(status_code=503, detail="Stripe is not configured.")
    stripe.api_key = cfg.stripe_secret_key
    if not user.stripeCustomerId:
        customer = stripe.Customer.create(email=user.email, name=user.name or None, metadata={"userId": user.id})
        user.stripeCustomerId = customer.id
        db.commit()
    session = stripe.checkout.Session.create(
        mode="subscription",
        customer=user.stripeCustomerId,
        line_items=[{"price": cfg.stripe_price_pro, "quantity": 1}],
        success_url=f"{cfg.app_url}/billing?status=success",
        cancel_url=f"{cfg.app_url}/billing?status=cancelled",
        metadata={"userId": user.id},
    )
    return str(session.url or "")


def create_stripe_portal_url(user: User) -> str:
    import stripe

    cfg = get_config()
    if not cfg.stripe_secret_key:
        raise HTTPException(status_code=503, detail="Stripe is not configured.")
    if not user.stripeCustomerId:
        raise HTTPException(status_code=400, detail="No Stripe billing account found.")
    stripe.api_key = cfg.stripe_secret_key
    session = stripe.billing_portal.Session.create(
        customer=user.stripeCustomerId,
        return_url=f"{cfg.app_url}/billing",
    )
    return str(session.url or "")

