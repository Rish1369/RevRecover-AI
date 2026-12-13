"""Merchant discovery endpoint so the frontend works zero-config out of the box."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db
from app.core.settings import get_settings
from app.models.merchant import Merchant
from app.services.demo_seed import ensure_demo_seeded

router = APIRouter(prefix="/merchants", tags=["merchants"])
settings = get_settings()


@router.get("/active")
async def get_active_merchant(session: AsyncSession = Depends(get_db)):
    """Return the active merchant (auto-seeding demo data if empty)."""
    result = await session.execute(select(Merchant).order_by(Merchant.created_at).limit(1))
    merchant = result.scalar_one_or_none()
    if not merchant:
        merchant_id = await ensure_demo_seeded(session)
        merchant = await session.get(Merchant, merchant_id)

    assert merchant is not None
    if settings.GEMINI_API_KEY:
        ai_engine = f"Gemini ({settings.GEMINI_MODEL})"
    elif settings.GROQ_API_KEY:
        ai_engine = f"Groq ({settings.GROQ_MODEL})"
    else:
        ai_engine = "Local Policy Planner (Demo)"

    return {
        "merchant_id": str(merchant.id),
        "name": merchant.name,
        "mode": merchant.mode,
        "demo_mode": settings.DEMO_MODE,
        "ai_engine": ai_engine,
        "voice_engine": "Microsoft Edge Neural TTS (Free)",
    }
