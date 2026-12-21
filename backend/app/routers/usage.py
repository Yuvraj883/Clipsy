from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.config import PRICING
from app.db import get_db
from app.models import User
from app.security.deps import get_optional_user
from app.services.billing import active_payment_provider, billing_enabled, payu_pro_amount_inr, usage_summary

router = APIRouter(prefix="/api", tags=["usage"])


@router.get("/usage")
def get_usage(user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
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
        }
    return usage_summary(db, user.id)

