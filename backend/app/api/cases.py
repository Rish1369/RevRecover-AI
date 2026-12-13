from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_serializer
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db, set_rls_context
from app.models.customer import Customer
from app.models.merchant import Merchant
from app.models.payment_event import PaymentEvent
from app.models.recovery_ledger import RecoveryLedger
from app.models.risk_case import RiskCase
from app.services.agent import execute_specific_skill, run_agent
from app.services.audit import append_audit
from app.services.diagnosis import diagnose_payment_failure

router = APIRouter(prefix="/cases", tags=["cases"])


class RiskCaseOut(BaseModel):
    id: uuid.UUID
    merchant_id: uuid.UUID
    customer_id: uuid.UUID | None
    customer_name: str | None
    customer_email: str | None
    customer_phone: str | None = None
    source_type: str
    source_id: str | None
    amount_paise: int | None = None
    diagnosis_code: str | None
    diagnosis_confidence: float | None
    risk_score: float | None
    status: str
    attempts_count: int
    created_at: datetime
    resolved_at: datetime | None

    model_config = {"from_attributes": True}

    @field_serializer("created_at", "resolved_at")
    def _serialize_dt(self, dt: datetime | None) -> str | None:
        if dt is None:
            return None
        if dt.tzinfo is None:
            return dt.replace(tzinfo=timezone.utc).isoformat()
        return dt.astimezone(timezone.utc).isoformat()


class SimulateFailureRequest(BaseModel):
    merchant_id: uuid.UUID
    customer_name: str = Field(default="Neha Kapoor")
    customer_email: str = Field(default="neha.kapoor@example.in")
    customer_phone: str = Field(default="+919820998877")
    amount_paise: int = Field(default=1499900, ge=100)
    error_code: str = Field(default="BAD_REQUEST_ERROR.PAYMENT_INSUFFICIENT_FUNDS")
    error_reason: str = Field(default="Debit failed due to insufficient balance")
    source_type: str = Field(default="payment_failure")
    auto_run_agent: bool = Field(default=True)


class ExecuteSkillRequest(BaseModel):
    skill_id: str
    input_json: dict[str, Any] | None = None


def _to_case_out(case: RiskCase, customer: Customer | None) -> RiskCaseOut:
    return RiskCaseOut(
        id=case.id,
        merchant_id=case.merchant_id,
        customer_id=case.customer_id,
        customer_name=customer.name if customer else None,
        customer_email=customer.email if customer else None,
        customer_phone=customer.phone if customer else None,
        source_type=case.source_type,
        source_id=case.source_id,
        amount_paise=case.amount_paise,
        diagnosis_code=case.diagnosis_code,
        diagnosis_confidence=case.diagnosis_confidence,
        risk_score=case.risk_score,
        status=case.status,
        attempts_count=case.attempts_count,
        created_at=case.created_at,
        resolved_at=case.resolved_at,
    )


@router.get("", response_model=list[RiskCaseOut])
async def list_cases(
    merchant_id: uuid.UUID,
    status: str | None = Query(default=None),
    source_type: str | None = Query(default=None),
    limit: int = Query(default=50, le=200),
    offset: int = Query(default=0),
    session: AsyncSession = Depends(get_db),
):
    """List risk cases for a merchant, with optional status/source_type filter."""
    await set_rls_context(session, merchant_id)

    q = (
        select(RiskCase, Customer)
        .outerjoin(Customer, RiskCase.customer_id == Customer.id)
        .where(RiskCase.merchant_id == merchant_id)
        .order_by(desc(RiskCase.created_at))
        .limit(limit)
        .offset(offset)
    )
    if status:
        q = q.where(RiskCase.status == status)
    if source_type:
        q = q.where(RiskCase.source_type == source_type)

    result = await session.execute(q)
    return [_to_case_out(case, customer) for case, customer in result.all()]


@router.get("/{case_id}", response_model=RiskCaseOut)
async def get_case(
    merchant_id: uuid.UUID,
    case_id: uuid.UUID,
    session: AsyncSession = Depends(get_db),
):
    await set_rls_context(session, merchant_id)
    result = await session.execute(
        select(RiskCase, Customer)
        .outerjoin(Customer, RiskCase.customer_id == Customer.id)
        .where(RiskCase.id == case_id, RiskCase.merchant_id == merchant_id)
    )
    row = result.one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="Case not found")
    case, customer = row
    return _to_case_out(case, customer)


@router.post("/simulate-failure")
async def simulate_failure(
    body: SimulateFailureRequest,
    session: AsyncSession = Depends(get_db),
):
    """Create a realistic failed payment/subscription case and optionally trigger the AI agent."""
    await set_rls_context(session, body.merchant_id)
    merchant = await session.get(Merchant, body.merchant_id)
    if not merchant:
        raise HTTPException(status_code=404, detail="Merchant not found")

    # Find or create customer by email
    cust_res = await session.execute(
        select(Customer).where(
            Customer.merchant_id == body.merchant_id,
            Customer.email == body.customer_email,
        )
    )
    customer = cust_res.scalar_one_or_none()
    if not customer:
        customer = Customer(
            id=uuid.uuid4(),
            merchant_id=body.merchant_id,
            name=body.customer_name,
            email=body.customer_email,
            phone=body.customer_phone,
            razorpay_customer_id=f"cust_sim_{uuid.uuid4().hex[:8]}",
            do_not_contact=False,
        )
        session.add(customer)
        await session.flush()

    source_id = f"pay_sim_{uuid.uuid4().hex[:10]}"
    diag = diagnose_payment_failure(body.error_code, body.error_reason)

    session.add(
        PaymentEvent(
            merchant_id=body.merchant_id,
            customer_id=customer.id,
            razorpay_payment_id=source_id,
            amount=body.amount_paise,
            currency="INR",
            status="failed",
            error_code=body.error_code,
            error_reason=body.error_reason,
        )
    )

    risk_case = RiskCase(
        id=uuid.uuid4(),
        merchant_id=body.merchant_id,
        customer_id=customer.id,
        source_type=body.source_type if body.source_type in ("payment_failure", "dropoff", "overdue_invoice", "subscription", "mandate") else "payment_failure",
        source_id=source_id,
        amount_paise=body.amount_paise,
        diagnosis_code=diag.code,
        diagnosis_confidence=diag.confidence,
        risk_score=round(min(0.95, 0.35 + (body.amount_paise / 5_000_000) * 0.4), 2),
        status="diagnosed",
        attempts_count=0,
    )
    session.add(risk_case)
    await session.flush()

    await append_audit(
        session,
        body.merchant_id,
        actor="system",
        action="risk_case.diagnosed",
        target_id=str(risk_case.id),
        detail=f"{customer.name} · {diag.code} ({diag.reasoning})",
    )

    action_out = None
    if body.auto_run_agent:
        action = await run_agent(session, merchant, risk_case, customer)
        action_out = {
            "id": str(action.id),
            "tool_name": action.tool_name,
            "status": action.status,
            "reasoning_summary": action.reasoning_summary,
            "policy_check_result": action.policy_check_result,
            "output_json": action.output_json,
        }

    await session.commit()
    await session.refresh(risk_case)
    return {
        "case": _to_case_out(risk_case, customer),
        "action": action_out,
    }


@router.post("/{case_id}/run-agent")
async def trigger_agent_on_case(
    merchant_id: uuid.UUID,
    case_id: uuid.UUID,
    session: AsyncSession = Depends(get_db),
):
    """Run one autonomous AI recovery cycle on the specified case."""
    await set_rls_context(session, merchant_id)
    merchant = await session.get(Merchant, merchant_id)
    risk_case = await session.get(RiskCase, case_id)
    if not merchant or not risk_case or risk_case.merchant_id != merchant_id:
        raise HTTPException(status_code=404, detail="Case or merchant not found")

    customer = await session.get(Customer, risk_case.customer_id) if risk_case.customer_id else None
    action = await run_agent(session, merchant, risk_case, customer)
    await session.commit()
    await session.refresh(risk_case)

    return {
        "case": _to_case_out(risk_case, customer),
        "action": {
            "id": str(action.id),
            "risk_case_id": str(action.risk_case_id),
            "tool_name": action.tool_name,
            "input_json": action.input_json,
            "reasoning_summary": action.reasoning_summary,
            "policy_check_result": action.policy_check_result,
            "policy_check_reason": action.policy_check_reason,
            "output_json": action.output_json,
            "status": action.status,
            "created_at": action.created_at,
        },
    }


@router.post("/{case_id}/execute-skill")
async def execute_skill_on_case(
    merchant_id: uuid.UUID,
    case_id: uuid.UUID,
    body: ExecuteSkillRequest,
    session: AsyncSession = Depends(get_db),
):
    """Execute a specific skill from the 16-skill catalog on a RiskCase."""
    await set_rls_context(session, merchant_id)
    merchant = await session.get(Merchant, merchant_id)
    risk_case = await session.get(RiskCase, case_id)
    if not merchant or not risk_case or risk_case.merchant_id != merchant_id:
        raise HTTPException(status_code=404, detail="Case or merchant not found")

    customer = await session.get(Customer, risk_case.customer_id) if risk_case.customer_id else None
    try:
        action = await execute_specific_skill(
            session=session,
            merchant=merchant,
            risk_case=risk_case,
            customer=customer,
            tool_name=body.skill_id,
            tool_input=body.input_json,
            actor="human",
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    await session.commit()
    await session.refresh(risk_case)
    return {
        "case": _to_case_out(risk_case, customer),
        "action": {
            "id": str(action.id),
            "risk_case_id": str(action.risk_case_id),
            "tool_name": action.tool_name,
            "input_json": action.input_json,
            "reasoning_summary": action.reasoning_summary,
            "policy_check_result": action.policy_check_result,
            "policy_check_reason": action.policy_check_reason,
            "output_json": action.output_json,
            "status": action.status,
            "created_at": action.created_at,
        },
    }


@router.post("/{case_id}/mark-recovered")
async def mark_case_recovered(
    merchant_id: uuid.UUID,
    case_id: uuid.UUID,
    session: AsyncSession = Depends(get_db),
):
    """Demo helper: attribute recovery revenue and close the case as recovered."""
    await set_rls_context(session, merchant_id)
    risk_case = await session.get(RiskCase, case_id)
    if not risk_case or risk_case.merchant_id != merchant_id:
        raise HTTPException(status_code=404, detail="Case not found")

    now = datetime.now(timezone.utc)
    amount = risk_case.amount_paise or 249900
    risk_case.status = "recovered"
    risk_case.resolved_at = now

    session.add(
        RecoveryLedger(
            merchant_id=merchant_id,
            risk_case_id=risk_case.id,
            amount_recovered=amount,
            currency="INR",
            attributed_at=now,
        )
    )
    await append_audit(
        session,
        merchant_id,
        actor="attribution",
        action="case.recovered",
        target_id=str(case_id),
        detail=f"Attributed ₹{amount / 100:,.0f} recovered",
    )
    await session.commit()
    return {"status": "recovered", "case_id": str(case_id), "amount_recovered": amount}


@router.post("/{case_id}/escalate", status_code=200)
async def escalate_case(
    merchant_id: uuid.UUID,
    case_id: uuid.UUID,
    session: AsyncSession = Depends(get_db),
):
    """Manually escalate a case to human review."""
    await set_rls_context(session, merchant_id)
    result = await session.execute(
        select(RiskCase).where(RiskCase.id == case_id, RiskCase.merchant_id == merchant_id)
    )
    case = result.scalar_one_or_none()
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")

    case.status = "escalated"
    case.resolved_at = datetime.now(timezone.utc)
    await append_audit(
        session,
        merchant_id,
        actor="human",
        action="case.manually_escalated",
        target_id=str(case_id),
    )
    await session.commit()
    return {"status": "escalated", "case_id": str(case_id)}
