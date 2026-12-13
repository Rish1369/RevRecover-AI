"""
Voice Recovery Agent API — free neural TTS via Microsoft Edge TTS (`edge-tts`)
with live conversational turn handling and backend skill execution.
"""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db, set_rls_context
from app.models.customer import Customer
from app.models.merchant import Merchant
from app.models.policy import Policy
from app.models.risk_case import RiskCase
from app.services.agent import execute_specific_skill
from app.services.audit import append_audit
from app.services.voice_agent import (
    AUDIO_CACHE_DIR,
    TONE_PROFILES,
    VOICE_PERSONAS,
    analyze_customer_utterance,
    generate_opening_script_with_gemini,
    synthesize_speech,
)

router = APIRouter(prefix="/voice", tags=["voice"])


class StartCallRequest(BaseModel):
    merchant_id: uuid.UUID
    case_id: uuid.UUID
    persona: str = Field(default="en-IN-NeerjaNeural")
    tone: str = Field(default="empathetic")


class VoiceHistoryTurn(BaseModel):
    role: str = Field(..., max_length=20)
    text: str = Field(..., max_length=1000)


class RespondCallRequest(BaseModel):
    merchant_id: uuid.UUID
    case_id: uuid.UUID
    call_id: str | None = None
    utterance: str = Field(..., min_length=1, max_length=1000)
    persona: str = Field(default="en-IN-NeerjaNeural")
    tone: str = Field(default="empathetic")
    history: list[VoiceHistoryTurn] = Field(default_factory=list)


class SpeakPreviewRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=600)
    persona: str = Field(default="en-IN-NeerjaNeural")
    tone: str = Field(default="empathetic")


@router.get("/personas")
async def list_personas():
    """List available free Indian neural voice personas and tone profiles."""
    return {
        "engine": "edge-tts (Microsoft Neural Voices · Free)",
        "personas": VOICE_PERSONAS,
        "tones": [{"id": k, "label": v["label"]} for k, v in TONE_PROFILES.items()],
    }


@router.post("/speak")
async def speak_preview(body: SpeakPreviewRequest):
    """Synthesize a custom preview clip for voice testing."""
    audio_url, fallback_tts = await synthesize_speech(
        body.text, persona=body.persona, tone=body.tone
    )
    return {
        "text": body.text,
        "persona": body.persona,
        "tone": body.tone,
        "audio_url": audio_url,
        "fallback_tts": fallback_tts,
    }


@router.post("/start-call")
async def start_voice_call(
    body: StartCallRequest,
    session: AsyncSession = Depends(get_db),
):
    """Initiate a live recovery voice call for a RiskCase and return synthesized greeting audio."""
    await set_rls_context(session, body.merchant_id)

    merchant = await session.get(Merchant, body.merchant_id)
    if not merchant:
        raise HTTPException(status_code=404, detail="Merchant not found")

    risk_case = await session.get(RiskCase, body.case_id)
    if not risk_case or risk_case.merchant_id != body.merchant_id:
        raise HTTPException(status_code=404, detail="Risk case not found")

    customer = (
        await session.get(Customer, risk_case.customer_id)
        if risk_case.customer_id
        else None
    )

    if customer and customer.do_not_contact:
        await append_audit(
            session,
            body.merchant_id,
            actor="voice_agent",
            action="voice.call.blocked_dnc",
            target_id=str(risk_case.id),
            detail=f"Blocked outbound voice call to DNC customer {customer.id}",
        )
        await session.commit()
        raise HTTPException(
            status_code=409,
            detail="Customer is on the Do-Not-Contact list. Policy Engine blocked outbound voice call.",
        )

    call_id = f"call_{uuid.uuid4().hex[:10]}"
    script, suggested_replies = await generate_opening_script_with_gemini(
        merchant_name=merchant.name,
        customer_name=customer.name if customer else None,
        amount_paise=risk_case.amount_paise,
        diagnosis_code=risk_case.diagnosis_code,
        persona=body.persona,
        tone=body.tone,
    )
    audio_url, fallback_tts = await synthesize_speech(
        script, persona=body.persona, tone=body.tone
    )

    await append_audit(
        session,
        body.merchant_id,
        actor="voice_agent",
        action="voice.call.started",
        target_id=str(risk_case.id),
        detail=f"Call {call_id} started with {body.persona} ({body.tone})",
    )
    await session.commit()

    return {
        "call_id": call_id,
        "case_id": str(risk_case.id),
        "customer_name": customer.name if customer else "Customer",
        "amount_paise": risk_case.amount_paise,
        "persona": body.persona,
        "tone": body.tone,
        "script": script,
        "audio_url": audio_url,
        "fallback_tts": fallback_tts,
        "suggested_replies": suggested_replies,
    }


@router.post("/respond")
async def respond_voice_turn(
    body: RespondCallRequest,
    session: AsyncSession = Depends(get_db),
):
    """
    Process a customer's spoken/typed response, classify intent, execute the
    matching backend recovery skill (policy-checked + audited), and synthesize reply audio.
    """
    await set_rls_context(session, body.merchant_id)

    merchant = await session.get(Merchant, body.merchant_id)
    if not merchant:
        raise HTTPException(status_code=404, detail="Merchant not found")

    risk_case = await session.get(RiskCase, body.case_id)
    if not risk_case or risk_case.merchant_id != body.merchant_id:
        raise HTTPException(status_code=404, detail="Risk case not found")

    customer = (
        await session.get(Customer, risk_case.customer_id)
        if risk_case.customer_id
        else None
    )

    policy_row = (
        await session.execute(
            select(Policy).where(
                Policy.merchant_id == body.merchant_id,
                Policy.key == "max_discount_pct",
            )
        )
    ).scalar_one_or_none()
    max_discount_pct = 15.0
    if policy_row and isinstance(policy_row.value, dict):
        try:
            max_discount_pct = float(policy_row.value.get("v", 15.0))
        except (TypeError, ValueError):
            max_discount_pct = 15.0

    analysis = await analyze_customer_utterance(
        utterance=body.utterance,
        customer_name=customer.name if customer else None,
        amount_paise=risk_case.amount_paise,
        diagnosis_code=risk_case.diagnosis_code,
        persona=body.persona,
        history=[{"role": h.role, "text": h.text} for h in body.history[-8:]],
        merchant_name=merchant.name,
        tone=body.tone,
        max_discount_pct=max_discount_pct,
    )

    recommended_skill: str = analysis.get("recommended_skill", "generate_upi_qr_intent")
    skill_args: dict[str, Any] = analysis.get("skill_args", {}) or {}
    reply_text: str = analysis.get("reply_text", "I have queued your payment link.")
    detected_intent: str = analysis.get("intent", "upi_link_request")
    sentiment: str = analysis.get("sentiment", "neutral")

    action_result: dict[str, Any] = {}
    triggered_skill = recommended_skill

    if recommended_skill == "none":
        await append_audit(
            session,
            body.merchant_id,
            actor="voice_agent",
            action="voice.turn.completed",
            target_id=str(risk_case.id),
            detail=f"Conversational closing (intent={detected_intent}): {reply_text[:180]}",
        )
        action_result = {"status": "conversation_closed", "note": "No additional skill required"}
    elif recommended_skill == "dnc_opt_out":
        if customer:
            customer.do_not_contact = True
        risk_case.status = "closed_unrecovered"
        await append_audit(
            session,
            body.merchant_id,
            actor="voice_agent",
            action="customer.dnc_opted_out",
            target_id=str(risk_case.id),
            detail=f"Customer requested opt-out during call: {body.utterance[:120]}",
        )
        action_result = {"status": "dnc_updated", "do_not_contact": True}
    else:
        # Ensure amount_paise is populated when relevant
        if recommended_skill in {"generate_upi_qr_intent", "create_payment_link"} and "amount_paise" not in skill_args:
            skill_args["amount_paise"] = risk_case.amount_paise or 249900

        action = await execute_specific_skill(
            session=session,
            merchant=merchant,
            risk_case=risk_case,
            customer=customer,
            tool_name=recommended_skill,
            tool_input=skill_args,
            actor="voice_agent",
            reasoning=f"Voice agent detected intent '{detected_intent}' ({sentiment}) and triggered {recommended_skill}.",
        )
        action_result = {
            "action_id": str(action.id),
            "status": action.status,
            "policy_check_result": action.policy_check_result,
            "policy_check_reason": action.policy_check_reason,
            "output": action.output_json,
        }

    audio_url, fallback_tts = await synthesize_speech(
        reply_text, persona=body.persona, tone=body.tone
    )
    await session.commit()
    await session.refresh(risk_case)

    return {
        "call_id": body.call_id,
        "reply_text": reply_text,
        "audio_url": audio_url,
        "fallback_tts": fallback_tts,
        "detected_intent": detected_intent,
        "sentiment": sentiment,
        "triggered_skill": triggered_skill,
        "action_result": action_result,
        "case_status": risk_case.status,
    }


@router.get("/audio/{filename}")
async def get_audio_file(filename: str):
    """Serve synthesized MP3 audio from the local cache safely."""
    safe_name = filename.strip()
    if "/" in safe_name or "\\" in safe_name or ".." in safe_name or not safe_name.endswith(".mp3"):
        raise HTTPException(status_code=400, detail="Invalid audio filename")

    target = (AUDIO_CACHE_DIR / safe_name).resolve()
    if not target.is_file() or target.parent != AUDIO_CACHE_DIR.resolve():
        raise HTTPException(status_code=404, detail="Audio clip not found")

    return FileResponse(path=str(target), media_type="audio/mpeg", filename=safe_name)
