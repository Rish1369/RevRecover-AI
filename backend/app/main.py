"""
Revenue Recovery Agent — FastAPI application entry point.
"""

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

import app.models  # noqa: F401 — ensure all ORM models register with Base.metadata
from app.api import actions, audit, cases, merchants, metrics, payments, policies, skills, voice, webhooks
from app.core.db import AsyncSessionLocal, Base, engine, is_sqlite
from app.core.settings import get_settings
from app.services.demo_seed import ensure_demo_seeded

settings = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI):
    if is_sqlite():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with AsyncSessionLocal() as session:
            await ensure_demo_seeded(session)
    yield


app = FastAPI(
    title="Revenue Recovery Agent API",
    description="Multi-tenant AI-powered revenue recovery system with 16 skills and neural voice agent",
    version="2.0.0",
    lifespan=lifespan,
)

# ── CORS ──────────────────────────────────────────────────────────────────────
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── Routers ───────────────────────────────────────────────────────────────────
app.include_router(merchants.router)
app.include_router(skills.router)
app.include_router(voice.router)
app.include_router(webhooks.router)
app.include_router(cases.router)
app.include_router(actions.router)
app.include_router(policies.router)
app.include_router(metrics.router)
app.include_router(audit.router)
app.include_router(payments.router)


@app.get("/health")
async def health():
    return {"status": "ok", "service": "revenue-recovery-agent", "version": "2.0.0"}
