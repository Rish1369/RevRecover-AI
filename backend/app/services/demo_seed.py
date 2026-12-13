"""
Zero-config demo seed for RevRecover AI.

Populates a realistic Indian SaaS/fintech merchant ("Kinetix Cloud India") with
customers, failed payments, recovery cases across every stage, 16-skill agent actions,
recovery ledger entries, promises to pay, and a valid SHA-256 audit hash chain.
"""

from __future__ import annotations

import logging
import uuid
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import encrypt_secret
from app.core.settings import get_settings
from app.models.agent_action import AgentAction
from app.models.customer import Customer
from app.models.merchant import Merchant
from app.models.payment_event import PaymentEvent
from app.models.policy import Policy
from app.models.promise import Promise
from app.models.recovery_ledger import RecoveryLedger
from app.models.risk_case import RiskCase
from app.models.usage import Usage
from app.services.audit import append_audit
from app.services.skills import DEFAULT_PLAYBOOK

logger = logging.getLogger(__name__)
settings = get_settings()

DEMO_POLICIES = {
    "max_actions_per_case": {"v": 5},
    "cooldown_hours": {"v": 0},
    "contact_hours_start": {"v": 0},
    "contact_hours_end": {"v": 24},
    "max_discount_pct": {"v": 15},
    "max_agent_spend_per_day": {"v": 25.0},
    "dnc_respect": {"v": True},
    "diagnosis_playbook": DEFAULT_PLAYBOOK,
}


async def ensure_demo_seeded(session: AsyncSession) -> uuid.UUID:
    """Idempotently seed the demo merchant and realistic Indian recovery portfolio."""
    existing_res = await session.execute(select(Merchant).limit(1))
    existing = existing_res.scalar_one_or_none()
    if existing:
        return existing.id

    now = datetime.now(timezone.utc)
    merchant = Merchant(
        id=uuid.uuid4(),
        name="Kinetix Cloud India",
        razorpay_key_id=settings.RAZORPAY_KEY_ID or settings.SEED_RAZORPAY_KEY_ID,
        razorpay_key_secret_enc=encrypt_secret(
            settings.RAZORPAY_KEY_SECRET or settings.SEED_RAZORPAY_KEY_SECRET
        ),
        razorpay_webhook_secret_enc=encrypt_secret(settings.SEED_RAZORPAY_WEBHOOK_SECRET),
        mode="test",
    )
    session.add(merchant)
    await session.flush()

    for key, value in DEMO_POLICIES.items():
        session.add(Policy(merchant_id=merchant.id, key=key, value=value))

    customers_spec = [
        ("Aarav Mehta", "aarav.mehta@finscale.in", "+919820114422", False),
        ("Priya Nair", "priya.nair@kaverilabs.in", "+919845229910", False),
        ("Rohan Deshmukh", "rohan@punecommerce.co.in", "+919765401188", False),
        ("Ananya Iyer", "ananya@madrasdesign.in", "+919840912345", False),
        ("Vikramaditya Rao", "vikram@hyderabadops.in", "+919949118822", False),
        ("Sneha Kulkarni", "sneha@bharatpayops.in", "+919822334455", False),
        ("Kabir Malhotra", "kabir@delhilogistics.in", "+919811223344", False),
        ("Meera Krishnan", "meera.k@kochidigital.in", "+919895001122", True),  # DNC customer
    ]

    customers: list[Customer] = []
    for idx, (name, email, phone, dnc) in enumerate(customers_spec):
        cust = Customer(
            id=uuid.uuid4(),
            merchant_id=merchant.id,
            name=name,
            email=email,
            phone=phone,
            razorpay_customer_id=f"cust_demo_{100 + idx}",
            do_not_contact=dnc,
        )
        session.add(cust)
        customers.append(cust)
    await session.flush()

    cases_spec = [
        # (cust_idx, source_type, source_id, amount_paise, diagnosis, conf, risk_score, status, attempts, days_ago, resolved_hours, skill_name, skill_out)
        (
            0, "payment_failure", "pay_Q8xK21mN9a", 1499900, "insufficient_funds", 0.96, 0.42, "recovered", 1, 9, 6,
            "generate_upi_qr_intent",
            {"intent_id": "upi_demo_01", "upi_uri": "upi://pay?pa=kinetix.recover@okaxis&am=14999.00&cu=INR", "status": "generated"},
        ),
        (
            1, "subscription", "sub_K9pL44xQ1w", 2499900, "mandate_expired", 0.95, 0.51, "recovered", 1, 7, 14,
            "send_mandate_update_link",
            {"subscription_id": "sub_K9pL44xQ1w", "auth_link": "https://rzp.io/sub/K9pL44xQ1w", "status": "sent"},
        ),
        (
            2, "dropoff", "ord_R7mN82cV4z", 899900, "price_hesitation", 0.79, 0.58, "recovered", 2, 6, 18,
            "offer_discount_link",
            {"short_url": "https://rzp.io/i/save899", "discount_pct": 10, "discounted_amount_paise": 809910, "status": "created"},
        ),
        (
            3, "overdue_invoice", "inv_M4vB19tP6y", 3200000, "early_overdue", 0.87, 0.36, "recovered", 1, 5, 11,
            "resend_invoice",
            {"invoice_id": "inv_M4vB19tP6y", "sent_to": "ananya@madrasdesign.in", "status": "issued"},
        ),
        (
            4, "payment_failure", "pay_T2wZ77nH3k", 4800000, "bank_declined", 0.90, 0.49, "recovered", 1, 4, 9,
            "switch_payment_rail",
            {"from_rail": "card", "to_rail": "upi_intent", "checkout_url": "https://rzp.io/i/upi-T2wZ", "status": "switched"},
        ),
        (
            5, "payment_failure", "pay_B5cF91jD8q", 1199900, "insufficient_funds", 0.94, 0.62, "monitoring", 1, 2, None,
            "place_voice_recovery_call",
            {"call_id": "call_demo_neerja01", "persona": "en-IN-NeerjaNeural", "tone": "empathetic", "status": "completed_greeting"},
        ),
        (
            6, "subscription", "sub_W3nH65yR2m", 1850000, "card_expired", 0.97, 0.55, "monitoring", 1, 2, None,
            "pause_subscription_grace",
            {"grace_days": 7, "grace_until": (now + timedelta(days=5)).date().isoformat(), "status": "grace_active"},
        ),
        (
            0, "dropoff", "ord_P6kL12mX9v", 649900, "payment_method_friction", 0.74, 0.41, "monitoring", 1, 1, None,
            "send_whatsapp_nudges",
            {"template_name": "revrecover_upi_1tap", "message_preview": "Hi Aarav, settle your ₹6,499 payment in 1 tap via UPI.", "status": "delivered"},
        ),
        (
            1, "payment_failure", "pay_J8rT43vN5b", 1599900, "technical_error", 0.85, 0.34, "diagnosed", 0, 1, None,
            None,
            None,
        ),
        (
            2, "subscription", "sub_H2xM79qC4d", 2999900, "recurring_failure", 0.88, 0.71, "diagnosed", 0, 0, None,
            None,
            None,
        ),
        (
            4, "overdue_invoice", "inv_D9pS31kW7f", 4500000, "disputed_likely", 0.72, 0.84, "escalated", 1, 3, None,
            "escalate_to_human",
            {"status": "escalated", "reason": "High-value ₹45,000 invoice disputed by enterprise procurement"},
        ),
        (
            7, "payment_failure", "pay_N1zQ58bL3g", 499900, "customer_cancelled", 0.95, 0.67, "closed_unrecovered", 0, 8, None,
            None,
            None,
        ),
    ]

    for item in cases_spec:
        (
            cust_idx, source_type, source_id, amt, diag, conf, risk_score,
            status, attempts, days_ago, resolved_hours, skill_name, skill_out,
        ) = item
        cust = customers[cust_idx]
        created_at = now - timedelta(days=days_ago, hours=3)
        resolved_at = (
            created_at + timedelta(hours=resolved_hours)
            if resolved_hours is not None
            else None
        )

        case = RiskCase(
            id=uuid.uuid4(),
            merchant_id=merchant.id,
            customer_id=cust.id,
            source_type=source_type,
            source_id=source_id,
            amount_paise=amt,
            diagnosis_code=diag,
            diagnosis_confidence=conf,
            risk_score=risk_score,
            status=status,
            attempts_count=attempts,
            created_at=created_at,
            resolved_at=resolved_at,
        )
        session.add(case)
        await session.flush()

        if source_type == "payment_failure":
            session.add(
                PaymentEvent(
                    merchant_id=merchant.id,
                    customer_id=cust.id,
                    razorpay_payment_id=source_id,
                    amount=amt,
                    currency="INR",
                    status="failed" if status != "recovered" else "captured",
                    error_code=diag.upper(),
                    error_reason=f"Simulated {diag.replace('_', ' ')}",
                    created_at=created_at,
                )
            )

        await append_audit(
            session,
            merchant.id,
            actor="system",
            action="risk_case.diagnosed",
            target_id=str(case.id),
            detail=f"{cust.name} · {diag} (confidence {int(conf * 100)}%)",
        )

        if skill_name and skill_out:
            action_status = "escalated" if skill_name == "escalate_to_human" else "executed"
            action = AgentAction(
                id=uuid.uuid4(),
                merchant_id=merchant.id,
                risk_case_id=case.id,
                tool_name=skill_name,
                input_json={"amount_paise": amt},
                reasoning_summary=f"Selected {skill_name.replace('_', ' ')} for {diag.replace('_', ' ')}.",
                policy_check_result="approved" if action_status == "executed" else "escalated",
                policy_check_reason="All policy checks passed" if action_status == "executed" else "Escalated to human queue",
                output_json=skill_out,
                status=action_status,
                created_at=created_at + timedelta(minutes=2),
            )
            session.add(action)
            await session.flush()

            await append_audit(
                session,
                merchant.id,
                actor="agent",
                action=f"action.executed.{skill_name}",
                target_id=str(case.id),
                detail=f"{cust.name}: {skill_name} completed",
            )

            if status == "recovered":
                session.add(
                    RecoveryLedger(
                        merchant_id=merchant.id,
                        risk_case_id=case.id,
                        amount_recovered=amt,
                        currency="INR",
                        recovered_via_action_id=action.id,
                        attributed_at=resolved_at or now,
                    )
                )
                await append_audit(
                    session,
                    merchant.id,
                    actor="attribution",
                    action="case.recovered",
                    target_id=str(case.id),
                    detail=f"Attributed ₹{amt / 100:,.0f} recovered via {skill_name}",
                )
        elif cust.do_not_contact:
            await append_audit(
                session,
                merchant.id,
                actor="policy_engine",
                action="policy.dnc_block",
                target_id=str(case.id),
                detail=f"Skipped outreach for DNC customer {cust.name}",
            )

    # Add a pending promise to pay on the Sneha Kulkarni monitoring case
    sneha_case_res = await session.execute(
        select(RiskCase).where(RiskCase.merchant_id == merchant.id, RiskCase.source_id == "pay_B5cF91jD8q")
    )
    sneha_case = sneha_case_res.scalar_one_or_none()
    if sneha_case:
        session.add(
            Promise(
                risk_case_id=sneha_case.id,
                promised_date=(now + timedelta(days=2)).date(),
                promised_amount=1199900,
                status="pending",
            )
        )

    session.add(
        Usage(
            merchant_id=merchant.id,
            date=date.today(),
            agent_calls=9,
            tokens_used=4280,
            cost_estimate=0.0031,
        )
    )

    await session.commit()
    logger.info("Seeded demo merchant %s (%s)", merchant.name, merchant.id)
    return merchant.id
