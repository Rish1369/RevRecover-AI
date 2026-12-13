"""Tests for the 16-skill registry, voice intent router, and SQLite demo seed + agent loop."""

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.db import Base
from app.models.customer import Customer
from app.models.merchant import Merchant
from app.models.risk_case import RiskCase
from app.services.agent import execute_specific_skill, run_agent
from app.services.audit import verify_chain
from app.services.demo_seed import ensure_demo_seeded
from app.services.skills import ALLOWED_TOOLS, DEFAULT_PLAYBOOK, SKILL_REGISTRY
from app.services.voice_agent import (
    VOICE_PERSONAS,
    analyze_customer_utterance_deterministic,
    build_opening_script,
    enforce_voice_guardrails,
)


def test_skill_registry_has_16_skills():
    assert len(SKILL_REGISTRY) == 16
    assert len(ALLOWED_TOOLS) == 16
    assert "place_voice_recovery_call" in ALLOWED_TOOLS
    assert "generate_upi_qr_intent" in ALLOWED_TOOLS
    assert "send_whatsapp_nudges" in ALLOWED_TOOLS
    assert "schedule_smart_retry" in ALLOWED_TOOLS
    assert "switch_payment_rail" in ALLOWED_TOOLS
    assert "pause_subscription_grace" in ALLOWED_TOOLS
    assert "run_churn_risk_scoring" in ALLOWED_TOOLS
    # Ensure every diagnosis maps to valid skills
    for diag, tools in DEFAULT_PLAYBOOK.items():
        assert len(tools) >= 1, f"Empty playbook for {diag}"
        for t in tools:
            assert t in ALLOWED_TOOLS


def test_voice_personas_and_intent_routing():
    assert len(VOICE_PERSONAS) == 4
    script, replies = build_opening_script(
        merchant_name="Kinetix Cloud India",
        customer_name="Aarav Mehta",
        amount_paise=1499900,
        diagnosis_code="insufficient_funds",
        persona="en-IN-NeerjaNeural",
        tone="empathetic",
    )
    assert "Aarav" in script
    assert "₹14,999" in script
    assert len(replies) >= 3

    upi_turn = analyze_customer_utterance_deterministic(
        "Please send me a UPI link on GPay", "Aarav Mehta", 1499900, "en-IN-NeerjaNeural"
    )
    assert upi_turn["recommended_skill"] == "generate_upi_qr_intent"

    promise_turn = analyze_customer_utterance_deterministic(
        "I will pay on Friday after salary credit", "Aarav Mehta", 1499900, "en-IN-NeerjaNeural"
    )
    assert promise_turn["recommended_skill"] == "log_promise_to_pay"

    dnc_turn = analyze_customer_utterance_deterministic(
        "Please stop calling me", "Aarav Mehta", 1499900, "en-IN-NeerjaNeural"
    )
    assert dnc_turn["recommended_skill"] == "dnc_opt_out"


def test_voice_guardrails_block_penalties_and_clamp_discount():
    threat = enforce_voice_guardrails(
        {
            "intent": "request_extension",
            "sentiment": "neutral",
            "reply_text": "नेहा जी, देरी पर पेनल्टी लग सकती है इसलिए आज ही भुगतान करें।",
            "recommended_skill": "log_promise_to_pay",
            "skill_args": {"promised_amount_paise": 9999999},
        },
        amount_paise=1499900,
        max_discount_pct=15.0,
        customer_name="Neha Kapoor",
        persona="hi-IN-MadhurNeural",
    )
    assert threat.get("guardrail_triggered") is True
    assert "पेनल्टी" not in threat["reply_text"]
    assert threat["skill_args"]["promised_amount_paise"] == 1499900

    clamped = enforce_voice_guardrails(
        {
            "intent": "discount_request",
            "sentiment": "hesitant",
            "reply_text": "Sure, here is a courtesy link.",
            "recommended_skill": "offer_discount_link",
            "skill_args": {"discount_pct": 50},
        },
        amount_paise=1499900,
        max_discount_pct=15.0,
        customer_name="Neha Kapoor",
        persona="en-IN-NeerjaNeural",
    )
    assert clamped["skill_args"]["discount_pct"] == 15.0

    closed = enforce_voice_guardrails(
        {
            "intent": "closing",
            "sentiment": "positive",
            "reply_text": "Thank you, Neha. Have a great day!",
            "recommended_skill": "none",
            "skill_args": {},
        },
        amount_paise=1499900,
    )
    assert closed["recommended_skill"] == "none"


@pytest.mark.asyncio
async def test_demo_seed_agent_and_audit_chain():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    Session = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    async with Session() as session:
        merchant_id = await ensure_demo_seeded(session)
        ok, msg = await verify_chain(session, merchant_id)
        assert ok, msg

        merchant = await session.get(Merchant, merchant_id)
        assert merchant is not None

        # Pick an open diagnosed case and run the autonomous agent
        from sqlalchemy import select

        res = await session.execute(
            select(RiskCase).where(
                RiskCase.merchant_id == merchant_id, RiskCase.status == "diagnosed"
            ).limit(1)
        )
        case = res.scalar_one()
        customer = await session.get(Customer, case.customer_id)
        action = await run_agent(session, merchant, case, customer)
        assert action.status == "executed"
        assert action.tool_name in ALLOWED_TOOLS

        # Execute a specific skill (UPI QR intent)
        upi_action = await execute_specific_skill(
            session, merchant, case, customer, "generate_upi_qr_intent"
        )
        assert upi_action.status == "executed"
        assert "upi://pay" in upi_action.output_json["upi_uri"]

        # Execute installment plan manually (operator-approved structured schedule)
        plan_action = await execute_specific_skill(
            session,
            merchant,
            case,
            customer,
            "offer_payment_plan",
            tool_input={"installments": 3},
            actor="human",
        )
        assert plan_action.status == "executed"
        assert plan_action.output_json["installments"] == 3
        schedule = plan_action.output_json["schedule"]
        assert len(schedule) == 3
        assert sum(item["amount_paise"] for item in schedule) == case.amount_paise

        await session.commit()
        ok2, msg2 = await verify_chain(session, merchant_id)
        assert ok2, msg2

    await engine.dispose()
