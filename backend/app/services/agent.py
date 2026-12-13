"""
RevRecover AI Agent Loop (16 recovery skills + Demo Mode deterministic fallback).

Flow:
  1. Build system prompt with merchant guardrails & 16-skill catalog
  2. Choose best skill via Groq (when GROQ_API_KEY is set) or smart deterministic planner
  3. Run through the Policy Engine (DNC, playbook, attempt cap, cooldown, contact hours, spend, approval)
  4. If approved -> execute against Razorpay / Demo simulator / Voice TTS -> log AgentAction
  5. If denied   -> log AgentAction (denied/skipped_dnc/escalated)
  6. Update risk_case.status, attempts_count, and usage metrics + SHA-256 audit chain
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any

import httpx
from groq import APIError, Groq, RateLimitError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.settings import get_settings
from app.models.agent_action import AgentAction
from app.models.customer import Customer
from app.models.merchant import Merchant
from app.models.promise import Promise
from app.models.risk_case import RiskCase
from app.models.usage import Usage
from app.services import razorpay_client as rzp
from app.services.audit import append_audit
from app.services.policy_engine import check_policy
from app.services.skills import ALLOWED_TOOLS, DEFAULT_PLAYBOOK, SKILL_MAP, SKILL_REGISTRY
from app.services.voice_agent import build_opening_script, format_rupees, synthesize_speech

settings = get_settings()
logger = logging.getLogger(__name__)

_client = Groq(api_key=settings.GROQ_API_KEY) if settings.GROQ_API_KEY else None
MODEL = settings.GROQ_MODEL

TOOL_SCHEMAS = {
    skill["id"]: {
        "description": skill["description"],
        "required": skill["required_args"],
        "properties": skill["properties"],
    }
    for skill in SKILL_REGISTRY
}


def _has_real_razorpay_keys(merchant: Merchant) -> bool:
    key = (merchant.razorpay_key_id or "").strip()
    return bool(key) and "placeholder" not in key and "..." not in key and not settings.DEMO_MODE


def _build_system_prompt(merchant: Merchant, policies: dict) -> str:
    tool_doc = "\n".join(
        f"  - {name}: {meta['description']}  Required fields: {meta['required']}"
        for name, meta in TOOL_SCHEMAS.items()
    )
    playbook = policies.get("diagnosis_playbook") or DEFAULT_PLAYBOOK
    playbook_doc = "\n".join(
        f"  - {diag}: {', '.join(tools)}" for diag, tools in playbook.items()
    )
    return f"""You are a revenue recovery agent for {merchant.name}.

Your ONLY job: choose ONE tool call from the list below to recover a failed payment or at-risk case.
Respond with ONLY valid JSON in this exact shape — no markdown, no prose, no extra keys:
{{
  "tool": "<tool_name>",
  "args": {{<key>: <value>, ...}},
  "reasoning": "<one sentence explaining the choice>"
}}

AVAILABLE SKILLS (16):
{tool_doc}

MERCHANT GUARDRAILS:
- Max actions per case: {policies.get('max_actions_per_case', 5)}
- Cooldown between touches: {policies.get('cooldown_hours', 4)} hours
- Contact hours: {policies.get('contact_hours_start', 0)}:00 – {policies.get('contact_hours_end', 24)}:00 IST
- Max discount: {policies.get('max_discount_pct', 15)}%
- Respect DNC list: always
- Mandate compliance: never trigger immediate re-charge; only notify-and-wait

DIAGNOSIS PLAYBOOK (skills allowed per diagnosis):
{playbook_doc}

RULES:
1. Always pick the LEAST intrusive effective action first.
2. If the diagnosis is ambiguous or no skill fits, call escalate_to_human.
3. Do NOT call more than one skill — choose the single best action.
4. Your response MUST be valid JSON only — no markdown fences, no extra text.
"""


def _default_args_for_skill(
    skill_id: str,
    risk_case: RiskCase,
    customer: Customer | None,
    policies: dict,
) -> dict[str, Any]:
    """Generate clean, valid arguments for any of the 16 skills from case context."""
    amount = risk_case.amount_paise or 249900
    c_name = customer.name if customer and customer.name else "Customer"
    amt_str = format_rupees(amount)
    max_discount = float(policies.get("max_discount_pct", 10) or 10)
    promised_date = (datetime.now(timezone.utc) + timedelta(days=3)).date().isoformat()

    defaults: dict[str, dict[str, Any]] = {
        "create_payment_link": {
            "amount_paise": amount,
            "description": f"Recovery payment for {risk_case.source_id or str(risk_case.id)[:8]}",
        },
        "generate_upi_qr_intent": {
            "amount_paise": amount,
            "upi_app_hint": "gpay",
        },
        "offer_discount_link": {
            "original_amount_paise": amount,
            "discount_pct": min(10, int(max_discount)),
        },
        "switch_payment_rail": {
            "from_rail": "card",
            "to_rail": "upi_intent",
        },
        "resend_invoice": {
            "razorpay_invoice_id": risk_case.source_id or f"inv_{str(risk_case.id)[:8]}",
        },
        "send_mandate_update_link": {
            "subscription_id": risk_case.source_id or f"sub_{str(risk_case.id)[:8]}",
        },
        "place_voice_recovery_call": {
            "persona": settings.VOICE_DEFAULT_PERSONA,
            "tone": "empathetic",
        },
        "send_whatsapp_nudges": {
            "template_name": "revrecover_upi_1tap",
            "message_preview": f"Hi {c_name}, your {amt_str} payment didn't go through. Tap below to settle safely via UPI in 10 seconds.",
        },
        "send_recovery_email": {
            "subject": f"Quick link to settle your {amt_str} payment",
            "body_summary": f"Friendly reminder for {c_name} with one-click Razorpay & UPI retry link for {amt_str}.",
        },
        "send_recovery_sms": {
            "message": f"Hi {c_name.split()[0]}, your {amt_str} payment needs a quick retry. Pay safely via UPI: https://rzp.io/i/{str(risk_case.id)[:8]}",
        },
        "schedule_smart_retry": {
            "retry_window": "tomorrow_10am_ist",
            "reason": f"Aligned to morning banking clearance window for {risk_case.diagnosis_code or 'payment_failure'}",
        },
        "run_churn_risk_scoring": {
            "signals": f"diagnosis={risk_case.diagnosis_code}, attempts={risk_case.attempts_count}, amount={amt_str}",
        },
        "pause_subscription_grace": {
            "grace_days": 7,
        },
        "offer_payment_plan": {
            "plan_summary": f"Split {amt_str} across 2 monthly UPI installments with zero interest.",
            "installments": 2,
        },
        "log_promise_to_pay": {
            "promised_date": promised_date,
            "promised_amount_paise": amount,
        },
        "escalate_to_human": {
            "reason": f"Requires specialist review for {risk_case.diagnosis_code or 'case'} ({amt_str}).",
        },
    }
    return defaults.get(skill_id, {"reason": "Standard recovery check"})


def _plan_deterministic_action(
    risk_case: RiskCase,
    customer: Customer | None,
    policies: dict,
) -> tuple[str, dict[str, Any], str]:
    """
    Choose the highest-priority playbook skill that fits attempt count & diagnosis
    when running without an external LLM key (or as an automatic fallback).
    """
    diag = risk_case.diagnosis_code or "_default"
    playbook = policies.get("diagnosis_playbook") or DEFAULT_PLAYBOOK
    candidates = playbook.get(diag) or playbook.get("_default") or ["send_recovery_email"]

    # Rotate along the playbook based on attempts_count so repeat runs escalate smartly
    idx = min(risk_case.attempts_count, len(candidates) - 1)
    chosen = candidates[idx]
    if chosen not in ALLOWED_TOOLS:
        chosen = "escalate_to_human"

    args = _default_args_for_skill(chosen, risk_case, customer, policies)
    skill_meta = SKILL_MAP.get(chosen)
    skill_label = skill_meta["name"] if skill_meta else chosen
    amt_str = format_rupees(risk_case.amount_paise)
    reasoning = (
        f"Selected '{skill_label}' for {diag.replace('_', ' ')} ({amt_str}, attempt #{risk_case.attempts_count + 1}) "
        f"based on merchant playbook priority and estimated +{skill_meta['estimated_lift_pct'] if skill_meta else 25}% recovery lift."
    )
    return chosen, args, reasoning


async def _load_policies(session: AsyncSession, merchant_id: uuid.UUID) -> dict:
    from app.models.policy import Policy

    result = await session.execute(
        select(Policy).where(Policy.merchant_id == merchant_id)
    )
    policies_rows = result.scalars().all()
    out = {}
    for row in policies_rows:
        val = row.value
        out[row.key] = val.get("v", val) if isinstance(val, dict) and "v" in val else val
    return out


async def _update_usage(
    session: AsyncSession,
    merchant_id: uuid.UUID,
    input_tokens: int,
    output_tokens: int,
):
    today = datetime.now(timezone.utc).date()
    result = await session.execute(
        select(Usage).where(Usage.merchant_id == merchant_id, Usage.date == today)
    )
    usage = result.scalar_one_or_none()
    cost = (input_tokens / 1_000_000) * 0.59 + (output_tokens / 1_000_000) * 0.79
    total_tokens = input_tokens + output_tokens
    if usage:
        usage.agent_calls += 1
        usage.tokens_used += total_tokens
        usage.cost_estimate += cost
    else:
        session.add(
            Usage(
                merchant_id=merchant_id,
                date=today,
                agent_calls=1,
                tokens_used=total_tokens,
                cost_estimate=cost,
            )
        )


def _compute_retry_time_utc(retry_window: str) -> datetime:
    """Compute the UTC timestamp matching an IST retry window string."""
    now_utc = datetime.now(timezone.utc)
    ist_offset = timedelta(hours=5, minutes=30)
    now_ist = now_utc + ist_offset
    win = (retry_window or "").lower()

    if "reconcile" in win or "15m" in win:
        return now_utc + timedelta(minutes=15)

    if "1st" in win or "salary" in win or "first" in win:
        target_ist = now_ist.replace(day=1, hour=10, minute=0, second=0, microsecond=0)
        if target_ist <= now_ist:
            if now_ist.month == 12:
                target_ist = target_ist.replace(year=now_ist.year + 1, month=1)
            else:
                target_ist = target_ist.replace(month=now_ist.month + 1)
        return (target_ist - ist_offset).replace(tzinfo=timezone.utc)

    if "7th" in win or "seventh" in win:
        target_ist = now_ist.replace(day=7, hour=10, minute=0, second=0, microsecond=0)
        if target_ist <= now_ist:
            if now_ist.month == 12:
                target_ist = target_ist.replace(year=now_ist.year + 1, month=1)
            else:
                target_ist = target_ist.replace(month=now_ist.month + 1)
        return (target_ist - ist_offset).replace(tzinfo=timezone.utc)

    # Default: next 10:00 AM IST
    target_ist = (now_ist + timedelta(days=1)).replace(hour=10, minute=0, second=0, microsecond=0)
    return (target_ist - ist_offset).replace(tzinfo=timezone.utc)


async def _execute_tool(
    session: AsyncSession,
    merchant: Merchant,
    customer: Customer | None,
    risk_case: RiskCase,
    tool_name: str,
    tool_input: dict,
    actor: str = "agent",
) -> dict:
    """Execute the approved skill against Razorpay or the local Demo simulator."""
    c_name = customer.name if customer else "Customer"
    c_email = customer.email if customer else "customer@example.com"
    c_phone = customer.phone if customer else "+919876543210"
    amount_paise = int(tool_input.get("amount_paise") or risk_case.amount_paise or 249900)
    short_ref = str(risk_case.id)[:8]
    real_rzp = _has_real_razorpay_keys(merchant)

    if tool_name == "create_payment_link":
        if real_rzp:
            return rzp.create_payment_link(
                merchant,
                amount_paise=amount_paise,
                customer_name=c_name,
                customer_email=c_email,
                customer_phone=c_phone,
                description=tool_input.get("description", "Payment Recovery"),
            )
        return {
            "id": f"plink_{uuid.uuid4().hex[:10]}",
            "short_url": f"https://rzp.io/i/{short_ref}",
            "amount_paise": amount_paise,
            "currency": "INR",
            "status": "created",
            "notify": {"email": c_email, "sms": c_phone},
            "mode": "demo_simulation",
        }

    if tool_name == "generate_upi_qr_intent":
        rupees = f"{amount_paise / 100:.2f}"
        upi_uri = (
            f"upi://pay?pa=kinetix.recover@okaxis&pn={merchant.name.replace(' ', '%20')}"
            f"&tr=RRA{short_ref.upper()}&am={rupees}&cu=INR"
        )
        return {
            "intent_id": f"upi_{uuid.uuid4().hex[:10]}",
            "upi_uri": upi_uri,
            "preferred_app": tool_input.get("upi_app_hint", "gpay"),
            "amount_paise": amount_paise,
            "expires_in_minutes": 45,
            "status": "generated",
        }

    if tool_name == "offer_discount_link":
        orig = int(tool_input.get("original_amount_paise") or amount_paise)
        disc_pct = float(tool_input.get("discount_pct") or 10)
        if real_rzp:
            return rzp.create_discount_payment_link(
                merchant,
                original_amount_paise=orig,
                discount_pct=disc_pct,
                customer_name=c_name,
                customer_email=c_email,
                customer_phone=c_phone,
            )
        discounted = int(orig * (1 - disc_pct / 100))
        return {
            "id": f"plink_disc_{uuid.uuid4().hex[:8]}",
            "short_url": f"https://rzp.io/i/save{short_ref[:6]}",
            "original_amount_paise": orig,
            "discounted_amount_paise": discounted,
            "discount_pct": disc_pct,
            "status": "created",
        }

    if tool_name == "switch_payment_rail":
        from_rail = tool_input.get("from_rail", "card")
        to_rail = tool_input.get("to_rail", "upi_intent")
        return {
            "status": "switched",
            "from_rail": from_rail,
            "to_rail": to_rail,
            "checkout_url": f"https://rzp.io/i/upi-{short_ref}",
            "expected_success_boost": "+31%",
        }

    if tool_name == "resend_invoice":
        inv_id = tool_input.get("razorpay_invoice_id") or risk_case.source_id or f"inv_{short_ref}"
        if real_rzp:
            return rzp.resend_invoice(merchant, inv_id)
        return {
            "invoice_id": inv_id,
            "sent_to": c_email,
            "channel": "email",
            "status": "issued",
        }

    if tool_name == "send_mandate_update_link":
        sub_id = tool_input.get("subscription_id") or risk_case.source_id or f"sub_{short_ref}"
        if real_rzp:
            return rzp.send_mandate_update_link(
                merchant,
                subscription_id=sub_id,
                customer_email=c_email,
                customer_phone=c_phone,
            )
        return {
            "subscription_id": sub_id,
            "auth_link": f"https://rzp.io/sub/{sub_id}",
            "notified": [c_email, c_phone],
            "status": "sent",
        }

    if tool_name == "place_voice_recovery_call":
        persona = tool_input.get("persona", settings.VOICE_DEFAULT_PERSONA)
        tone = tool_input.get("tone", "empathetic")
        custom_script = str(tool_input.get("script") or "").strip()
        if custom_script:
            script = custom_script
        else:
            script, _ = build_opening_script(
                merchant_name=merchant.name,
                customer_name=c_name,
                amount_paise=risk_case.amount_paise,
                diagnosis_code=risk_case.diagnosis_code,
                persona=persona,
                tone=tone,
            )
        audio_url, fallback_tts = await synthesize_speech(script, persona=persona, tone=tone)
        return {
            "call_id": f"call_{uuid.uuid4().hex[:10]}",
            "persona": persona,
            "tone": tone,
            "to_phone": c_phone,
            "script": script,
            "audio_url": audio_url,
            "fallback_tts": fallback_tts,
            "status": "completed_greeting",
        }

    if tool_name == "send_whatsapp_nudges":
        return {
            "message_id": f"wamid.{uuid.uuid4().hex[:14]}",
            "to_phone": c_phone,
            "template_name": tool_input.get("template_name", "revrecover_upi_1tap"),
            "message_preview": tool_input.get(
                "message_preview",
                f"Hi {c_name}, complete your {format_rupees(amount_paise)} payment safely via UPI.",
            ),
            "cta_url": f"https://rzp.io/i/wa-{short_ref}",
            "status": "delivered",
        }

    if tool_name in {"send_recovery_email", "send_recovery_sms"}:
        return {
            "status": "dispatched",
            "channel": tool_name,
            "recipient": c_email if tool_name == "send_recovery_email" else c_phone,
            "payload": tool_input,
        }

    if tool_name == "schedule_smart_retry":
        retry_win = str(tool_input.get("retry_window", "tomorrow_10am_ist"))
        next_run = _compute_retry_time_utc(retry_win)
        return {
            "job_id": f"retry_{uuid.uuid4().hex[:10]}",
            "retry_window": retry_win,
            "scheduled_for_utc": next_run.isoformat(),
            "reason": tool_input.get("reason", "Payday & bank clearing peak alignment"),
            "status": "scheduled",
        }

    if tool_name == "run_churn_risk_scoring":
        raw_prob = tool_input.get("churn_probability")
        score = float(raw_prob) if isinstance(raw_prob, (int, float)) else (risk_case.risk_score if risk_case.risk_score is not None else 0.64)
        band = str(tool_input.get("risk_band") or ("high" if score >= 0.7 else ("medium" if score >= 0.4 else "low")))
        next_move = str(tool_input.get("recommended_next_move") or ("offer_discount_link" if band == "high" else "generate_upi_qr_intent"))
        return {
            "churn_probability": round(score, 2),
            "risk_band": band,
            "recommended_next_move": next_move,
            "signals_evaluated": tool_input.get("signals", risk_case.diagnosis_code or "payment_history"),
            "status": "scored",
        }

    if tool_name == "pause_subscription_grace":
        grace_days = int(tool_input.get("grace_days", 7))
        grace_until = (datetime.now(timezone.utc) + timedelta(days=grace_days)).date().isoformat()
        return {
            "grace_days": grace_days,
            "grace_until": grace_until,
            "subscription_id": risk_case.source_id or f"sub_{short_ref}",
            "status": "grace_active",
        }

    if tool_name == "log_promise_to_pay":
        raw_date = str(tool_input.get("promised_date") or "")
        try:
            p_date = date.fromisoformat(raw_date)
        except ValueError:
            p_date = (datetime.now(timezone.utc) + timedelta(days=3)).date()
        p_amt = int(tool_input.get("promised_amount_paise") or amount_paise)
        session.add(
            Promise(
                risk_case_id=risk_case.id,
                promised_date=p_date,
                promised_amount=p_amt,
                status="pending",
            )
        )
        return {
            "status": "logged",
            "promised_date": p_date.isoformat(),
            "promised_amount_paise": p_amt,
        }

    if tool_name == "offer_payment_plan":
        try:
            raw_count = int(tool_input.get("installments") or 2)
        except (TypeError, ValueError):
            raw_count = 2
        installments = max(2, min(12, raw_count))
        base_paise = amount_paise // installments
        remainder = amount_paise - base_paise * installments
        now_utc = datetime.now(timezone.utc)
        schedule = [
            {
                "installment_no": idx + 1,
                "due_date": (now_utc + timedelta(days=3 + idx * 30)).date().isoformat(),
                "amount_paise": base_paise + (remainder if idx == 0 else 0),
                "status": "scheduled",
            }
            for idx in range(installments)
        ]
        summary = str(
            tool_input.get("plan_summary")
            or f"Split {format_rupees(amount_paise)} across {installments} monthly UPI installments with 0% interest."
        )
        return {
            "plan_id": f"plan_{uuid.uuid4().hex[:10]}",
            "status": "approved_and_sent" if actor == "human" else "queued_for_approval",
            "approval_mode": "human_operator" if actor == "human" else "requires_human_approval",
            "total_amount_paise": amount_paise,
            "installments": installments,
            "per_installment_paise": base_paise,
            "interest_rate_pct": 0,
            "plan_summary": summary,
            "payment_link": f"https://rzp.io/i/plan-{short_ref}",
            "sent_to": [c_email, c_phone],
            "schedule": schedule,
        }

    if tool_name == "escalate_to_human":
        return {"status": "escalated", "reason": tool_input.get("reason", "")}

    raise ValueError(f"Unknown skill: {tool_name}")


async def _call_gemini(system_prompt: str, user_message: str) -> tuple[str, int, int]:
    """Call Google Gemini (Vertex AI Express for AQ. keys, or AI Studio) with strict JSON response."""
    model = settings.GEMINI_MODEL or "gemini-3-flash-preview"
    if settings.GEMINI_API_KEY.startswith("AQ."):
        url = f"https://aiplatform.googleapis.com/v1beta1/publishers/google/models/{model}:generateContent"
    else:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    gen_cfg: dict[str, Any] = {
        "temperature": 0.1,
        "maxOutputTokens": 2048,
        "responseMimeType": "application/json",
    }
    if "gemini-3" in model:
        gen_cfg["thinkingConfig"] = {"thinkingLevel": "MINIMAL"}

    payload = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_message}]}],
        "generationConfig": gen_cfg,
    }
    async with httpx.AsyncClient(timeout=25.0) as client:
        resp = await client.post(
            url,
            params={"key": settings.GEMINI_API_KEY},
            json=payload,
        )
        resp.raise_for_status()
        data = resp.json()

    candidates = data.get("candidates") or []
    text = ""
    if candidates:
        parts = candidates[0].get("content", {}).get("parts") or []
        text = "".join(p.get("text", "") for p in parts if not p.get("thought"))
    usage = data.get("usageMetadata") or {}
    in_tok = int(usage.get("promptTokenCount") or 0)
    out_tok = int(usage.get("candidatesTokenCount") or 0)
    return text, in_tok, out_tok


def _call_groq_sync(
    system_prompt: str,
    user_message: str,
    max_retries: int = 3,
    initial_delay: float = 2.0,
) -> tuple[str, int, int]:
    """Synchronous Groq call with retry on rate-limit."""
    assert _client is not None
    delay = initial_delay
    for attempt in range(max_retries):
        try:
            response = _client.chat.completions.create(
                model=MODEL,
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_message},
                ],
                temperature=0.1,
                max_tokens=512,
                response_format={"type": "json_object"},
            )
            text = response.choices[0].message.content or ""
            input_tokens = response.usage.prompt_tokens if response.usage else 0
            output_tokens = response.usage.completion_tokens if response.usage else 0
            return text, input_tokens, output_tokens
        except RateLimitError as exc:
            if attempt == max_retries - 1:
                raise exc
            time.sleep(delay)
            delay = min(delay * 2, 30)
        except APIError as exc:
            raise exc
    raise RuntimeError("Groq call exhausted retries")


async def _call_groq(system_prompt: str, user_message: str) -> tuple[str, int, int]:
    loop = asyncio.get_event_loop()
    return await loop.run_in_executor(None, _call_groq_sync, system_prompt, user_message)


def _parse_tool_response(raw: str) -> tuple[str, dict, str]:
    data = json.loads(raw)
    tool_name = str(data.get("tool", "")).strip()
    args = data.get("args", {})
    reasoning = str(data.get("reasoning", ""))
    if tool_name not in ALLOWED_TOOLS:
        raise ValueError(f"Unknown tool '{tool_name}' returned by LLM")
    if not isinstance(args, dict):
        args = {}
    return tool_name, args, reasoning


async def _apply_policy_and_execute(
    session: AsyncSession,
    merchant: Merchant,
    risk_case: RiskCase,
    customer: Customer | None,
    tool_name: str,
    tool_input: dict,
    reasoning: str,
    actor: str = "agent",
) -> AgentAction:
    """Shared policy-gate + execution + audit pipeline for autonomous and manual skill runs."""
    action = AgentAction(
        merchant_id=merchant.id,
        risk_case_id=risk_case.id,
        tool_name=tool_name,
        input_json=tool_input,
        reasoning_summary=reasoning,
        status="pending",
    )
    session.add(action)
    await session.flush()

    policy_result = await check_policy(
        session, merchant.id, risk_case, customer, tool_name, actor=actor
    )

    action.policy_check_result = policy_result.action_status
    action.policy_check_reason = policy_result.reason
    action.status = policy_result.action_status

    if not policy_result.allowed:
        await append_audit(
            session,
            merchant.id,
            actor="policy_engine",
            action=f"action.denied.{policy_result.action_status}",
            target_id=str(risk_case.id),
            detail=f"{tool_name}: {policy_result.reason}",
        )
        if policy_result.action_status == "escalated":
            risk_case.status = "escalated"
        return action

    try:
        output = await _execute_tool(
            session, merchant, customer, risk_case, tool_name, tool_input, actor=actor
        )
        action.output_json = output
        action.status = "executed"
        risk_case.attempts_count += 1

        if tool_name == "escalate_to_human":
            risk_case.status = "escalated"
        else:
            risk_case.status = "monitoring"

        await append_audit(
            session,
            merchant.id,
            actor=actor,
            action=f"action.executed.{tool_name}",
            target_id=str(risk_case.id),
            detail=json.dumps(output)[:450],
        )
    except Exception as exc:
        action.status = "failed"
        action.output_json = {"error": str(exc)}
        await append_audit(
            session,
            merchant.id,
            actor=actor,
            action=f"action.failed.{tool_name}",
            target_id=str(risk_case.id),
            detail=str(exc),
        )
        logger.error("Skill %s failed for case %s: %s", tool_name, risk_case.id, exc)

    return action


async def run_agent(
    session: AsyncSession,
    merchant: Merchant,
    risk_case: RiskCase,
    customer: Customer | None,
) -> AgentAction:
    """Run one iteration of the autonomous agent loop for `risk_case`."""
    policies = await _load_policies(session, merchant.id)

    tool_name: str | None = None
    tool_input: dict[str, Any] = {}
    reasoning = ""

    system_prompt = _build_system_prompt(merchant, policies)
    user_message = (
        f"RISK CASE:\n"
        f"  ID: {risk_case.id}\n"
        f"  Source: {risk_case.source_type} ({risk_case.source_id})\n"
        f"  Amount: {format_rupees(risk_case.amount_paise)}\n"
        f"  Diagnosis: {risk_case.diagnosis_code} ({(risk_case.diagnosis_confidence or 0):.0%})\n"
        f"  Status: {risk_case.status} | Attempts: {risk_case.attempts_count}\n"
        f"CUSTOMER:\n"
        f"  Name: {customer.name if customer else 'unknown'}\n"
        f"  Email: {customer.email if customer else 'unknown'}\n"
        f"  Phone: {customer.phone if customer else 'unknown'}\n"
        "Choose ONE skill. Respond with ONLY the JSON object."
    )

    # 1. Primary orchestrator: Google Gemini AI Studio
    if settings.GEMINI_API_KEY:
        try:
            raw_text, in_tok, out_tok = await _call_gemini(system_prompt, user_message)
            await _update_usage(session, merchant.id, in_tok, out_tok)
            tool_name, tool_input, reasoning = _parse_tool_response(raw_text)
        except Exception as exc:
            logger.warning("Gemini orchestrator error (%s); trying fallback.", exc)

    # 2. Secondary fallback: Groq
    if tool_name is None and _client is not None:
        try:
            raw_text, in_tok, out_tok = await _call_groq(system_prompt, user_message)
            await _update_usage(session, merchant.id, in_tok, out_tok)
            tool_name, tool_input, reasoning = _parse_tool_response(raw_text)
        except Exception as exc:
            logger.warning("Groq planner error (%s); falling back to deterministic planner.", exc)

    # 3. Deterministic Playbook Planner fallback
    if tool_name is None:
        tool_name, tool_input, reasoning = _plan_deterministic_action(risk_case, customer, policies)
        await _update_usage(session, merchant.id, 380, 95)

    return await _apply_policy_and_execute(
        session=session,
        merchant=merchant,
        risk_case=risk_case,
        customer=customer,
        tool_name=tool_name,
        tool_input=tool_input,
        reasoning=reasoning,
        actor="agent",
    )


async def _generate_skill_payload_with_gemini(
    merchant: Merchant,
    risk_case: RiskCase,
    customer: Customer | None,
    tool_name: str,
    policies: dict,
) -> tuple[dict[str, Any], str, int, int] | None:
    """Ask Gemini to author realistic, personalized JSON args and reasoning for a specific skill."""
    if not settings.GEMINI_API_KEY:
        return None
    skill_meta = SKILL_MAP[tool_name]
    schema = TOOL_SCHEMAS.get(tool_name, {})
    extra_hint = (
        " Include a natural 2-sentence 'script' addressed to the customer by first name."
        if tool_name == "place_voice_recovery_call"
        else ""
    )
    sys_prompt = (
        f"You are the revenue recovery orchestrator for {merchant.name}.\n"
        f"Generate realistic, human-sounding JSON arguments and a 1-sentence reasoning for skill '{tool_name}'.\n"
        f"Skill description: {skill_meta['description']}\n"
        f"Required args: {schema.get('required', [])}\n"
        f"Properties: {schema.get('properties', {})}\n"
        f"Max discount allowed: {policies.get('max_discount_pct', 15)}%.{extra_hint}\n"
        "Respond ONLY with valid JSON: {\"args\": {...}, \"reasoning\": \"...\"}"
    )
    user_msg = (
        f"CASE:\n"
        f"  ID: {risk_case.id} | Source: {risk_case.source_type} ({risk_case.source_id})\n"
        f"  Amount: {format_rupees(risk_case.amount_paise)} ({risk_case.amount_paise or 249900} paise)\n"
        f"  Diagnosis: {risk_case.diagnosis_code} | Attempts: {risk_case.attempts_count}\n"
        f"CUSTOMER:\n"
        f"  Name: {customer.name if customer else 'Customer'}\n"
        f"  Email: {customer.email if customer else 'customer@example.in'}\n"
        f"  Phone: {customer.phone if customer else '+919820000000'}"
    )
    try:
        raw, in_tok, out_tok = await _call_gemini(sys_prompt, user_msg)
        data = json.loads(raw)
        args = data.get("args")
        reasoning = str(data.get("reasoning") or "").strip()
        if isinstance(args, dict):
            return args, reasoning, in_tok, out_tok
    except Exception as exc:
        logger.warning("Gemini skill payload fallback for %s: %s", tool_name, exc)
    return None


async def execute_specific_skill(
    session: AsyncSession,
    merchant: Merchant,
    risk_case: RiskCase,
    customer: Customer | None,
    tool_name: str,
    tool_input: dict[str, Any] | None = None,
    actor: str = "agent",
    reasoning: str | None = None,
) -> AgentAction:
    """Execute a specific skill from the 16-skill catalog via the Policy Engine & Audit Chain."""
    if tool_name not in ALLOWED_TOOLS:
        raise ValueError(f"Unknown skill '{tool_name}'")

    policies = await _load_policies(session, merchant.id)
    merged_input = _default_args_for_skill(tool_name, risk_case, customer, policies)

    gemini_reasoning = ""
    if not tool_input and settings.GEMINI_API_KEY:
        generated = await _generate_skill_payload_with_gemini(
            merchant, risk_case, customer, tool_name, policies
        )
        if generated:
            gen_args, gen_reason, in_tok, out_tok = generated
            merged_input.update(gen_args)
            gemini_reasoning = gen_reason
            await _update_usage(session, merchant.id, in_tok, out_tok)
        else:
            await _update_usage(session, merchant.id, 220, 70)
    else:
        await _update_usage(session, merchant.id, 220, 70)

    if tool_input:
        merged_input.update(tool_input)

    skill_meta = SKILL_MAP[tool_name]
    final_reasoning = (
        reasoning
        or gemini_reasoning
        or f"Executed '{skill_meta['name']}' via {skill_meta['channel']} for {risk_case.diagnosis_code or 'case'}."
    )

    return await _apply_policy_and_execute(
        session=session,
        merchant=merchant,
        risk_case=risk_case,
        customer=customer,
        tool_name=tool_name,
        tool_input=merged_input,
        reasoning=final_reasoning,
        actor=actor,
    )
