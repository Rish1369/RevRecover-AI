from __future__ import annotations

import uuid
from datetime import datetime, timezone, timedelta

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, Integer

from app.core.db import get_db, set_rls_context
from app.models.risk_case import RiskCase
from app.models.recovery_ledger import RecoveryLedger
from app.models.agent_action import AgentAction

router = APIRouter(prefix="/metrics", tags=["metrics"])


class RecoveryMetrics(BaseModel):
    total_cases: int
    recovered_cases: int
    escalated_cases: int
    closed_unrecovered_cases: int
    monitoring_cases: int
    recovery_rate_pct: float
    total_at_risk_paise: int
    total_recovered_paise: int
    avg_recovery_days: float | None
    by_diagnosis: list[dict]
    by_tool: list[dict]


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


@router.get("/recovery", response_model=RecoveryMetrics)
async def get_recovery_metrics(
    merchant_id: uuid.UUID,
    days: int = Query(default=30, description="Lookback window in days"),
    session: AsyncSession = Depends(get_db),
):
    await set_rls_context(session, merchant_id)
    since = datetime.now(timezone.utc) - timedelta(days=days)

    # Case counts by status
    result = await session.execute(
        select(RiskCase.status, func.count(RiskCase.id).label("cnt"))
        .where(RiskCase.merchant_id == merchant_id, RiskCase.created_at >= since)
        .group_by(RiskCase.status)
    )
    status_counts = {row.status: row.cnt for row in result.all()}

    total = sum(status_counts.values())
    recovered = status_counts.get("recovered", 0)
    recovery_rate = round((recovered / total * 100) if total else 0.0, 1)

    # Total recovered amount
    ledger_result = await session.execute(
        select(func.sum(RecoveryLedger.amount_recovered))
        .where(
            RecoveryLedger.merchant_id == merchant_id,
            RecoveryLedger.attributed_at >= since,
        )
    )
    total_recovered = int(ledger_result.scalar_one() or 0)

    # Total currently at risk (open / non-recovered cases in window)
    at_risk_result = await session.execute(
        select(func.sum(RiskCase.amount_paise))
        .where(
            RiskCase.merchant_id == merchant_id,
            RiskCase.created_at >= since,
            RiskCase.status.in_(["detected", "diagnosed", "action_taken", "monitoring", "escalated"]),
        )
    )
    total_at_risk = int(at_risk_result.scalar_one() or 0)

    # Average time-to-recovery (days) computed portably in Python
    recovered_rows = await session.execute(
        select(RiskCase.created_at, RiskCase.resolved_at)
        .where(
            RiskCase.merchant_id == merchant_id,
            RiskCase.status == "recovered",
            RiskCase.created_at >= since,
            RiskCase.resolved_at.is_not(None),
        )
    )
    durations = []
    for created_at, resolved_at in recovered_rows.all():
        c = _ensure_utc(created_at)
        r = _ensure_utc(resolved_at)
        if c and r and r >= c:
            durations.append((r - c).total_seconds() / 86400.0)
    avg_days = round(sum(durations) / len(durations), 1) if durations else None

    # Breakdown by diagnosis code
    diag_result = await session.execute(
        select(
            RiskCase.diagnosis_code,
            func.count(RiskCase.id).label("total"),
            func.sum(
                (RiskCase.status == "recovered").cast(Integer)
            ).label("recovered"),
        )
        .where(RiskCase.merchant_id == merchant_id, RiskCase.created_at >= since)
        .group_by(RiskCase.diagnosis_code)
        .order_by(func.count(RiskCase.id).desc())
    )
    by_diagnosis = [
        {
            "diagnosis_code": row.diagnosis_code or "unknown",
            "total": row.total,
            "recovered": row.recovered or 0,
            "recovery_rate_pct": round(
                ((row.recovered or 0) / row.total * 100) if row.total else 0, 1
            ),
        }
        for row in diag_result.all()
    ]

    # Breakdown by tool
    tool_result = await session.execute(
        select(AgentAction.tool_name, func.count(AgentAction.id).label("cnt"))
        .where(
            AgentAction.merchant_id == merchant_id,
            AgentAction.status == "executed",
            AgentAction.created_at >= since,
        )
        .group_by(AgentAction.tool_name)
        .order_by(func.count(AgentAction.id).desc())
    )
    by_tool = [{"tool": row.tool_name, "count": row.cnt} for row in tool_result.all()]

    return RecoveryMetrics(
        total_cases=total,
        recovered_cases=recovered,
        escalated_cases=status_counts.get("escalated", 0),
        closed_unrecovered_cases=status_counts.get("closed_unrecovered", 0),
        monitoring_cases=status_counts.get("monitoring", 0),
        recovery_rate_pct=recovery_rate,
        total_at_risk_paise=total_at_risk,
        total_recovered_paise=total_recovered,
        avg_recovery_days=avg_days,
        by_diagnosis=by_diagnosis,
        by_tool=by_tool,
    )
