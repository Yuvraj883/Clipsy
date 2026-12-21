from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse, RedirectResponse
from sqlalchemy.orm import Session

from app.config import PRICING, get_config
from app.db import get_db
from app.models import User
from app.schemas import HackCodeRequest
from app.security.deps import get_optional_user, require_user
from app.services.billing import (
    HACK_UNLIMITED_STATUS,
    activate_pro_30_days,
    active_payment_provider,
    billing_enabled,
    create_payu_payment_link,
    create_stripe_checkout_url,
    create_stripe_portal_url,
    payu_pro_amount_inr,
    stripe_enabled,
    usage_summary,
    verify_hack_code,
    verify_payu_callback,
    verify_payu_response_hash,
)

router = APIRouter(prefix="/api/billing", tags=["billing"])


@router.get("")
def get_billing(user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    if user is None:
        return {
            "plan": "free",
            "guest": True,
            "billingEnabled": billing_enabled(),
            "paymentProvider": active_payment_provider(),
            "proAmountInr": payu_pro_amount_inr(),
            "subscription": {"status": "", "periodStart": None, "periodEnd": None},
            "videos": {"used": 0, "limit": PRICING["freeVideos"], "remaining": PRICING["freeVideos"]},
            "sourceMinutes": {"used": 0, "limit": PRICING["freeSourceMinutes"], "remaining": PRICING["freeSourceMinutes"]},
            "reels": {"used": 0, "limit": PRICING["freeReels"], "remaining": PRICING["freeReels"]},
            "priceUsd": PRICING["proMonthlyUsd"],
            "priceInr": payu_pro_amount_inr(),
            "proMinutes": PRICING["proSourceMinutes"],
            "freeMinutes": PRICING["freeSourceMinutes"],
            "freeVideos": PRICING["freeVideos"],
            "freeReels": PRICING["freeReels"],
            "cancelAtPeriodEnd": False,
            "canManage": False,
            "portalAvailable": False,
        }
    usage = usage_summary(db, user.id)
    return {
        **usage,
        "priceUsd": PRICING["proMonthlyUsd"],
        "priceInr": payu_pro_amount_inr(),
        "proMinutes": PRICING["proSourceMinutes"],
        "freeMinutes": PRICING["freeSourceMinutes"],
        "freeVideos": PRICING["freeVideos"],
        "freeReels": PRICING["freeReels"],
        "cancelAtPeriodEnd": bool(user.cancelAtPeriodEnd),
        "canManage": bool(stripe_enabled() and user.stripeCustomerId),
        "portalAvailable": bool(stripe_enabled() and user.stripeCustomerId),
    }


@router.post("/checkout")
def checkout(user: User = Depends(require_user), db: Session = Depends(get_db)):
    if not billing_enabled():
        raise HTTPException(status_code=503, detail="Billing is not configured on this server.")
    provider = active_payment_provider()
    if provider == "payu":
        return {"url": create_payu_payment_link(user)}
    return {"url": create_stripe_checkout_url(db, user)}


@router.post("/portal")
def portal(user: User = Depends(require_user)):
    return {"url": create_stripe_portal_url(user)}


@router.post("/hack-code")
def apply_hack_code(body: HackCodeRequest, user: User = Depends(require_user), db: Session = Depends(get_db)):
    if not verify_hack_code(body.code):
        raise HTTPException(status_code=403, detail="Invalid code.")
    user.subscriptionStatus = HACK_UNLIMITED_STATUS
    db.commit()
    return {"ok": True, "plan": "unlimited"}


@router.post("/webhook")
async def stripe_webhook(request: Request, db: Session = Depends(get_db)):
    import stripe

    cfg = get_config()
    if not cfg.stripe_secret_key or not cfg.stripe_webhook_secret:
        raise HTTPException(status_code=503, detail="Stripe webhook is not configured.")
    sig = request.headers.get("stripe-signature", "")
    payload = await request.body()
    stripe.api_key = cfg.stripe_secret_key
    try:
        event = stripe.Webhook.construct_event(payload, sig, cfg.stripe_webhook_secret)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid Stripe signature.")

    etype = event["type"]
    obj = event["data"]["object"]
    if etype == "checkout.session.completed":
        user_id = (obj.get("metadata") or {}).get("userId")
        customer_id = obj.get("customer")
        sub_id = obj.get("subscription")
        if user_id:
            user = db.get(User, user_id)
            if user:
                user.stripeCustomerId = customer_id or user.stripeCustomerId
                user.stripeSubscriptionId = sub_id or user.stripeSubscriptionId
                user.subscriptionStatus = "active"
                db.commit()
    elif etype in ("customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"):
        customer_id = obj.get("customer")
        user = db.query(User).filter(User.stripeCustomerId == customer_id).first() if customer_id else None
        if user:
            user.stripeSubscriptionId = obj.get("id") or user.stripeSubscriptionId
            user.subscriptionStatus = str(obj.get("status") or "")
            if obj.get("current_period_start"):
                user.currentPeriodStart = datetime.fromtimestamp(float(obj["current_period_start"]), tz=timezone.utc)
            if obj.get("current_period_end"):
                user.currentPeriodEnd = datetime.fromtimestamp(float(obj["current_period_end"]), tz=timezone.utc)
            user.cancelAtPeriodEnd = bool(obj.get("cancel_at_period_end"))
            db.commit()
    return JSONResponse({"received": True})


@router.get("/payu/callback")
@router.post("/payu/callback")
async def payu_callback(
    request: Request,
    userId: str | None = None,
    inv: str | None = None,
    sig: str | None = None,
    db: Session = Depends(get_db),
):
    cfg = get_config()
    if not verify_payu_callback(sig, userId, inv):
        return RedirectResponse(url=f"{cfg.app_url}/billing?status=failed", status_code=303)
    if request.method == "POST":
        form = dict(await request.form())
        status = str(form.get("status") or "").lower()
        if cfg.payu_merchant_salt and form.get("hash"):
            if not verify_payu_response_hash({k: str(v) for k, v in form.items()}, cfg.payu_merchant_salt, str(form["hash"])):
                return RedirectResponse(url=f"{cfg.app_url}/billing?status=failed", status_code=303)
        if status == "success" and userId:
            activate_pro_30_days(db, userId)
            return RedirectResponse(url=f"{cfg.app_url}/billing?status=success", status_code=303)
    return RedirectResponse(url=f"{cfg.app_url}/billing?status=pending", status_code=303)


@router.post("/payu/webhook")
async def payu_webhook(request: Request, db: Session = Depends(get_db)):
    cfg = get_config()
    form = {k: str(v) for k, v in (await request.form()).items()}
    if not cfg.payu_merchant_salt or not verify_payu_response_hash(form, cfg.payu_merchant_salt, form.get("hash", "")):
        raise HTTPException(status_code=400, detail="Invalid PayU signature.")
    if form.get("status", "").lower() == "success" and form.get("udf1"):
        activate_pro_30_days(db, form["udf1"])
    return {"ok": True}

