from __future__ import annotations

import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, field_serializer
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc

from app.core.db import get_db, set_rls_context
from app.models.audit_log import AuditLog

router = APIRouter(prefix="/audit", tags=["audit"])


class AuditLogOut(BaseModel):
    id: uuid.UUID
    actor: str
    action: str
    target_id: str | None
    detail: str | None
    hash: str
    prev_hash: str | None
    created_at: datetime

    model_config = {"from_attributes": True}

    @field_serializer("created_at")
    def _serialize_dt(self, dt: datetime) -> str:
        if dt.tzinfo is None:
            return dt.replace(tzinfo=timezone.utc).isoformat()
        return dt.astimezone(timezone.utc).isoformat()


@router.get("", response_model=list[AuditLogOut])
async def list_audit_log(
    merchant_id: uuid.UUID,
    target_id: str | None = Query(default=None),
    limit: int = Query(default=100, le=500),
    offset: int = Query(default=0),
    session: AsyncSession = Depends(get_db),
):
    await set_rls_context(session, merchant_id)
    q = select(AuditLog).where(AuditLog.merchant_id == merchant_id)
    if target_id:
        q = q.where(AuditLog.target_id == target_id)
    result = await session.execute(
        q.order_by(desc(AuditLog.created_at)).limit(limit).offset(offset)
    )
    return result.scalars().all()


@router.get("/verify-chain")
async def verify_audit_chain(
    merchant_id: uuid.UUID,
    session: AsyncSession = Depends(get_db),
):
    """Verify the integrity of the audit log hash chain."""
    from app.services.audit import verify_chain
    await set_rls_context(session, merchant_id)
    ok, message = await verify_chain(session, merchant_id)
    return {"chain_valid": ok, "message": message}
