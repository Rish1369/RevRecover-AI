"""
Free Neural Audio / Voice Recovery Agent powered by Microsoft Edge TTS (`edge-tts`).

Produces real Indian-accent neural MP3 audio streams with zero API cost, and
provides a clean `fallback_tts` flag so the browser Web Speech API can take over
if the host is offline.
"""

from __future__ import annotations

import json
import logging
import re
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import edge_tts

from app.core.settings import get_settings

logger = logging.getLogger(__name__)
settings = get_settings()

AUDIO_CACHE_DIR = Path(__file__).resolve().parents[2] / "audio_cache"
AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)

VOICE_PERSONAS = [
    {
        "id": "en-IN-NeerjaNeural",
        "name": "Neerja",
        "language": "English (India)",
        "style": "Warm, conversational, empathetic",
        "sample_line": "Hi, this is Neerja calling from Kinetix Cloud regarding your recent invoice.",
    },
    {
        "id": "en-IN-PrabhatNeural",
        "name": "Prabhat",
        "language": "English (India)",
        "style": "Calm, concise, executive",
        "sample_line": "Hello, Prabhat here from billing support with a quick payment link update.",
    },
    {
        "id": "hi-IN-SwaraNeural",
        "name": "Swara",
        "language": "Hindi / Hinglish",
        "style": "Friendly, reassuring, clear",
        "sample_line": "Namaste, main Swara bol rahi hoon Kinetix billing desk se.",
    },
    {
        "id": "hi-IN-MadhurNeural",
        "name": "Madhur",
        "language": "Hindi / Hinglish",
        "style": "Steady, polite, solution-focused",
        "sample_line": "Namaste, main Madhur hoon. Aapke pending payment ke liye ek quick UPI link share karna tha.",
    },
]

PERSONA_MAP = {p["id"]: p for p in VOICE_PERSONAS}

ALLOWED_VOICE_SKILLS = {
    "generate_upi_qr_intent",
    "send_whatsapp_nudges",
    "log_promise_to_pay",
    "offer_discount_link",
    "offer_payment_plan",
    "switch_payment_rail",
    "pause_subscription_grace",
    "schedule_smart_retry",
    "escalate_to_human",
    "dnc_opt_out",
    "none",
}

FORBIDDEN_VOICE_PHRASES = (
    "penalty",
    "penalties",
    "पेनल्टी",
    "जुर्माना",
    "legal action",
    "court",
    "cibil",
    "credit score",
    "police",
    "arrest",
    "blacklist",
)

TONE_PROFILES = {
    "empathetic": {"label": "Empathetic", "rate": "-4%", "pitch": "+0Hz"},
    "plain": {"label": "Plain", "rate": "+0%", "pitch": "+0Hz"},
    "firm": {"label": "Firm", "rate": "+4%", "pitch": "-2Hz"},
}


def format_rupees(amount_paise: int | None) -> str:
    rupees = (amount_paise or 249900) / 100
    if rupees.is_integer():
        return f"₹{int(rupees):,}"
    return f"₹{rupees:,.2f}"


async def synthesize_speech(
    text: str,
    persona: str = "en-IN-NeerjaNeural",
    tone: str = "empathetic",
) -> tuple[str | None, bool]:
    """
    Synthesize `text` to an MP3 file in `audio_cache/` using free `edge-tts`.
    Returns (audio_url, fallback_tts).
    """
    voice = persona if persona in PERSONA_MAP else settings.VOICE_DEFAULT_PERSONA
    profile = TONE_PROFILES.get(tone, TONE_PROFILES["empathetic"])
    filename = f"voice_{uuid.uuid4().hex[:14]}.mp3"
    output_path = AUDIO_CACHE_DIR / filename

    try:
        communicate = edge_tts.Communicate(
            text=text,
            voice=voice,
            rate=profile["rate"],
            pitch=profile["pitch"],
        )
        await communicate.save(str(output_path))
        if output_path.exists() and output_path.stat().st_size > 0:
            return f"/voice/audio/{filename}", False
    except Exception as exc:
        logger.warning("edge-tts synthesis failed (%s); falling back to browser TTS.", exc)
        if output_path.exists():
            output_path.unlink(missing_ok=True)

    return None, True


def build_opening_script(
    merchant_name: str,
    customer_name: str | None,
    amount_paise: int | None,
    diagnosis_code: str | None,
    persona: str,
    tone: str,
) -> tuple[str, list[str]]:
    """Build a natural, non-robotic opening line and quick customer reply prompts."""
    first_name = (customer_name or "there").split()[0]
    amt_text = format_rupees(amount_paise)
    agent_name = PERSONA_MAP.get(persona, VOICE_PERSONAS[0])["name"]
    is_hindi = persona.startswith("hi-IN")
    diag = diagnosis_code or "payment_failure"

    reason_phrase_en = {
        "insufficient_funds": "the bank returned an insufficient balance code on the first attempt",
        "card_expired": "the saved card appears to have expired",
        "bank_declined": "your bank declined the card transaction",
        "price_hesitation": "you paused right at checkout",
        "mandate_expired": "your UPI Autopay mandate needs a quick re-approval",
        "early_overdue": "the latest invoice is a couple of days past its due date",
        "recurring_failure": "your subscription renewal didn't go through automatically",
    }.get(diag, "the payment didn't complete")

    if is_hindi:
        script = (
            f"Namaste {first_name} ji, main {agent_name} bol rahi hoon {merchant_name} billing desk se. "
            f"Aapka {amt_text} ka payment complete nahi ho paaya kyunki {reason_phrase_en}. "
            f"Kya main aapko abhi ek instant UPI link WhatsApp kar doon, ya aap kisi aur date par pay karna chahenge?"
        )
    elif tone == "firm":
        script = (
            f"Hello {first_name}, this is {agent_name} from {merchant_name}. "
            f"Your {amt_text} invoice is pending because {reason_phrase_en}. "
            f"We can clear this in ten seconds over UPI or schedule a confirmed payment date to keep your account active."
        )
    else:
        script = (
            f"Hi {first_name}, {agent_name} calling from {merchant_name}. "
            f"I noticed your {amt_text} payment didn't go through because {reason_phrase_en}. "
            f"No stress at all. Would you like me to text a one-tap UPI link right now, or schedule this for payday?"
        )

    suggested_replies = [
        "Send me a UPI link on WhatsApp",
        "I can pay on Friday after salary credit",
        "My card expired, can we switch to UPI?",
        "Can I get a small discount or 7-day grace?",
        "Please stop calling me",
    ]
    return script, suggested_replies


async def generate_opening_script_with_gemini(
    merchant_name: str,
    customer_name: str | None,
    amount_paise: int | None,
    diagnosis_code: str | None,
    persona: str,
    tone: str,
) -> tuple[str, list[str]]:
    """Use Gemini to author a personalized opening voice script, falling back cleanly."""
    fallback_script, fallback_replies = build_opening_script(
        merchant_name=merchant_name,
        customer_name=customer_name,
        amount_paise=amount_paise,
        diagnosis_code=diagnosis_code,
        persona=persona,
        tone=tone,
    )
    if not settings.GEMINI_API_KEY:
        return fallback_script, fallback_replies

    agent_name = PERSONA_MAP.get(persona, VOICE_PERSONAS[0])["name"]
    lang_hint = "natural conversational Hinglish (Roman script)" if persona.startswith("hi-IN") else "warm Indian English"
    prompt = (
        f"You are {agent_name}, a voice recovery specialist at {merchant_name}. Tone: {tone}. Language: {lang_hint}.\n"
        f"Customer: {customer_name or 'Customer'}, Pending amount: {format_rupees(amount_paise)}, Diagnosis: {diagnosis_code or 'payment_failure'}.\n"
        "Write a concise 2-sentence spoken greeting mentioning their first name, exact rupee amount, why it failed, and offering a 1-tap UPI link or payday schedule.\n"
        "Also suggest 5 short realistic customer reply options.\n"
        "Respond ONLY with JSON: {\"script\": \"...\", \"suggested_replies\": [\"...\", ...]}"
    )
    try:
        import httpx

        model = settings.GEMINI_MODEL or "gemini-3-flash-preview"
        url = (
            f"https://aiplatform.googleapis.com/v1beta1/publishers/google/models/{model}:generateContent"
            if settings.GEMINI_API_KEY.startswith("AQ.")
            else f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        )
        gen_cfg: dict[str, Any] = {
            "temperature": 0.3,
            "maxOutputTokens": 768,
            "responseMimeType": "application/json",
        }
        if "gemini-3" in model:
            gen_cfg["thinkingConfig"] = {"thinkingLevel": "MINIMAL"}

        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                url,
                params={"key": settings.GEMINI_API_KEY},
                json={"contents": [{"role": "user", "parts": [{"text": prompt}]}], "generationConfig": gen_cfg},
            )
            resp.raise_for_status()
            data = resp.json()
        parts = (data.get("candidates") or [{}])[0].get("content", {}).get("parts") or []
        raw = "".join(p.get("text", "") for p in parts if not p.get("thought"))
        parsed = json.loads(raw or "{}")
        script = str(parsed.get("script") or "").strip()
        replies = parsed.get("suggested_replies")
        if script:
            clean_replies = (
                [str(r) for r in replies[:5]]
                if isinstance(replies, list) and len(replies) >= 3
                else fallback_replies
            )
            return script, clean_replies
    except Exception as exc:
        logger.warning("Gemini opening script fallback triggered: %s", exc)

    return fallback_script, fallback_replies


def analyze_customer_utterance_deterministic(
    utterance: str,
    customer_name: str | None,
    amount_paise: int | None,
    persona: str,
) -> dict[str, Any]:
    """Classify customer speech into an intent, sentiment, reply, and recovery skill."""
    text = utterance.lower().strip()
    first_name = (customer_name or "there").split()[0]
    amt_text = format_rupees(amount_paise)
    is_hindi = persona.startswith("hi-IN")
    promised_date = (datetime.now(timezone.utc) + timedelta(days=3)).date().isoformat()

    if any(k in text for k in ["stop", "don't call", "do not call", "dnc", "unsubscribe", "mat call", "band"]):
        reply = (
            f"Understood, {first_name}. I've marked your number as do-not-contact immediately and paused all automated reminders."
            if not is_hindi
            else f"Bilkul {first_name} ji, maine aapka number do-not-contact par mark kar diya hai. Aage koi call nahi aayegi."
        )
        return {
            "intent": "dnc_request",
            "sentiment": "negative",
            "reply_text": reply,
            "recommended_skill": "dnc_opt_out",
            "skill_args": {"reason": "Customer requested opt-out during voice call"},
        }

    if any(k in text for k in ["human", "manager", "dispute", "refund", "wrong", "fraud", "agent", "person"]):
        reply = (
            f"Got it, {first_name}. I'm routing your {amt_text} case to a senior billing specialist with all call notes so you don't have to repeat yourself."
        )
        return {
            "intent": "human_handoff",
            "sentiment": "concerned",
            "reply_text": reply,
            "recommended_skill": "escalate_to_human",
            "skill_args": {"reason": f"Customer asked for specialist review: {utterance[:120]}"},
        }

    if any(k in text for k in ["discount", "expensive", "cost", "budget", "kam", "off", "waive", "too high"]):
        reply = (
            f"I completely understand, {first_name}. I've checked our merchant policy and generated a one-time 10% courtesy link for {amt_text} so you can settle smoothly."
        )
        return {
            "intent": "discount_request",
            "sentiment": "hesitant",
            "reply_text": reply,
            "recommended_skill": "offer_discount_link",
            "skill_args": {"original_amount_paise": amount_paise or 249900, "discount_pct": 10},
        }

    if any(k in text for k in ["grace", "pause", "hold", "extension", "extend", "ruk"]):
        reply = (
            f"No problem, {first_name}. I've activated a 7-day subscription grace window on your account so your access stays uninterrupted while you sort out billing."
        )
        return {
            "intent": "grace_pause",
            "sentiment": "relieved",
            "reply_text": reply,
            "recommended_skill": "pause_subscription_grace",
            "skill_args": {"grace_days": 7},
        }

    if any(k in text for k in ["friday", "tomorrow", "kal", "salary", "payday", "next week", "monday", "promise", "date", "later", "baad"]):
        reply = (
            f"Perfect, {first_name}. I've logged your promise to pay {amt_text} by {promised_date} and paused reminders until then."
        )
        return {
            "intent": "promise_to_pay",
            "sentiment": "cooperative",
            "reply_text": reply,
            "recommended_skill": "log_promise_to_pay",
            "skill_args": {
                "promised_date": promised_date,
                "promised_amount_paise": amount_paise or 249900,
            },
        }

    if any(k in text for k in ["card", "expired", "switch", "declined", "bank", "limit"]):
        reply = (
            f"That happens often with cards, {first_name}. I've switched your checkout rail to instant UPI Intent and generated a fresh QR link for {amt_text}."
        )
        return {
            "intent": "rail_switch",
            "sentiment": "cooperative",
            "reply_text": reply,
            "recommended_skill": "switch_payment_rail",
            "skill_args": {"from_rail": "card", "to_rail": "upi_intent"},
        }

    if any(k in text for k in ["whatsapp", "nudge", "message", "text"]):
        reply = (
            f"Done, {first_name}. I just pushed an interactive WhatsApp payment message for {amt_text} with a one-tap Pay Now button."
        )
        return {
            "intent": "whatsapp_link",
            "sentiment": "positive",
            "reply_text": reply,
            "recommended_skill": "send_whatsapp_nudges",
            "skill_args": {
                "template_name": "revrecover_upi_1tap",
                "message_preview": f"Hi {first_name}, complete your {amt_text} payment securely in 1 tap via UPI.",
            },
        }

    if any(k in text for k in ["paid", "already", "done", "debited", "ho gaya"]):
        reply = (
            f"Thank you for confirming, {first_name}. I've scheduled an immediate bank reconciliation check so your ledger updates automatically."
        )
        return {
            "intent": "already_paid",
            "sentiment": "positive",
            "reply_text": reply,
            "recommended_skill": "schedule_smart_retry",
            "skill_args": {"retry_window": "reconcile_15m", "reason": "Customer stated payment completed"},
        }

    # Default cooperative path: instant UPI intent
    reply = (
        f"Right away, {first_name}. I've generated a fresh {amt_text} UPI deep-link for GPay, PhonePe, or Paytm and queued it to your phone."
        if not is_hindi
        else f"Bilkul {first_name} ji, maine aapke liye {amt_text} ka fresh UPI link generate kar diya hai. Aap GPay ya PhonePe se turant pay kar sakte hain."
    )
    return {
        "intent": "upi_link_request",
        "sentiment": "positive",
        "reply_text": reply,
        "recommended_skill": "generate_upi_qr_intent",
        "skill_args": {"amount_paise": amount_paise or 249900, "upi_app_hint": "gpay"},
    }


def enforce_voice_guardrails(
    parsed: dict[str, Any],
    *,
    amount_paise: int | None,
    max_discount_pct: float = 15.0,
    customer_name: str | None = None,
    persona: str = "en-IN-NeerjaNeural",
) -> dict[str, Any]:
    """Clamp voice LLM skill proposals to merchant policy bounds and strip prohibited threats."""
    out = dict(parsed)
    skill = str(out.get("recommended_skill") or "generate_upi_qr_intent").strip()
    if skill not in ALLOWED_VOICE_SKILLS:
        skill = "generate_upi_qr_intent"
    out["recommended_skill"] = skill

    args = out.get("skill_args")
    skill_args: dict[str, Any] = dict(args) if isinstance(args, dict) else {}
    total_paise = int(amount_paise or 249900)

    if skill == "offer_discount_link":
        try:
            raw_pct = float(skill_args.get("discount_pct", min(10.0, max_discount_pct)))
        except (TypeError, ValueError):
            raw_pct = min(10.0, max_discount_pct)
        skill_args["discount_pct"] = max(1.0, min(float(max_discount_pct), raw_pct))
        skill_args.setdefault("original_amount_paise", total_paise)
    elif skill == "offer_payment_plan":
        try:
            raw_inst = int(skill_args.get("installments", 2))
        except (TypeError, ValueError):
            raw_inst = 2
        skill_args["installments"] = max(2, min(6, raw_inst))
    elif skill == "log_promise_to_pay":
        raw_promised = skill_args.get("promised_amount_paise")
        try:
            promised_amt = int(raw_promised) if raw_promised is not None else total_paise
        except (TypeError, ValueError):
            promised_amt = total_paise
        skill_args["promised_amount_paise"] = max(100, min(total_paise, promised_amt))
        if not skill_args.get("promised_date"):
            skill_args["promised_date"] = (datetime.now(timezone.utc) + timedelta(days=3)).date().isoformat()
    elif skill in {"generate_upi_qr_intent", "create_payment_link"}:
        skill_args["amount_paise"] = total_paise

    out["skill_args"] = skill_args

    reply = str(out.get("reply_text") or "").strip()
    if any(phrase in reply.lower() for phrase in FORBIDDEN_VOICE_PHRASES):
        first = (customer_name or "there").split()[0]
        amt_str = format_rupees(total_paise)
        is_hindi = persona.startswith("hi-IN")
        if skill == "log_promise_to_pay":
            out["reply_text"] = (
                f"Bilkul {first} ji, maine aapki {amt_str} payment ki date note kar li hai aur tab tak koi automated reminder nahi aayega."
                if is_hindi
                else f"Of course, {first}. I've noted your payment date for {amt_str} and paused automated reminders until then."
            )
        elif skill == "offer_payment_plan":
            out["reply_text"] = (
                f"Samajh sakta hoon {first} ji. Aap {amt_str} ko 2 easy zero-interest installments mein split kar sakte hain, kya main approval ke liye submit kar doon?"
                if is_hindi
                else f"I understand, {first}. We can split {amt_str} into 2 zero-interest monthly installments—shall I submit that plan for you?"
            )
        elif skill == "none":
            out["reply_text"] = (
                f"Dhanyavaad {first} ji, aapka din shubh ho."
                if is_hindi
                else f"Thank you, {first}. Wishing you a great day ahead."
            )
        else:
            out["reply_text"] = (
                f"Bilkul {first} ji, maine aapke {amt_str} payment ke liye ek secure 1-tap UPI link bhej diya hai."
                if is_hindi
                else f"Certainly, {first}. I've queued a secure one-tap UPI payment link for {amt_str} with zero extra fees."
            )
        out["guardrail_triggered"] = True

    return out


async def analyze_customer_utterance(
    utterance: str,
    customer_name: str | None,
    amount_paise: int | None,
    diagnosis_code: str | None,
    persona: str,
    *,
    history: list[dict[str, str]] | None = None,
    merchant_name: str = "Kinetix Cloud India",
    tone: str = "empathetic",
    max_discount_pct: float = 15.0,
) -> dict[str, Any]:
    """
    Use Gemini (primary) or Groq (secondary) for natural spoken reply + skill selection
    with strict compliance guardrails and recent call memory, falling back deterministically.
    """
    history_lines = []
    for turn in (history or [])[-8:]:
        role = "Agent" if turn.get("role") == "agent" else "Customer"
        txt = str(turn.get("text") or "").strip()
        if txt:
            history_lines.append(f"{role}: {txt}")
    history_block = "\n".join(history_lines) if history_lines else "(Call just started)"

    today_iso = datetime.now(timezone.utc).date().isoformat()
    prompt = (
        f"You are a polite, compliant Indian fintech voice recovery specialist for {merchant_name} (tone: {tone}).\n"
        f"Customer: {customer_name or 'Customer'} | Pending amount: {format_rupees(amount_paise)} ({amount_paise or 249900} paise) | "
        f"Diagnosis: {diagnosis_code or 'payment_failure'} | Today UTC date: {today_iso}.\n\n"
        f"RECENT CALL TRANSCRIPT:\n{history_block}\n\n"
        f"CUSTOMER JUST SAID:\n{utterance!r}\n\n"
        "STRICT GUARDRAILS (MUST FOLLOW):\n"
        "1. NEVER threaten or mention penalties, late fees, legal action, court, CIBIL/credit score impact, or service termination.\n"
        f"2. NEVER invent unapproved partial/half-payment demands or discounts exceeding {max_discount_pct}%.\n"
        "3. Map your offer cleanly to ONE allowed skill:\n"
        "   - Future date / next month / payday -> 'log_promise_to_pay' (include promised_date YYYY-MM-DD & promised_amount_paise) or 'schedule_smart_retry'.\n"
        "   - Request to split payments -> 'offer_payment_plan' (installments 2 or 3, 0% interest, subject to operator approval).\n"
        f"   - Discount request -> 'offer_discount_link' (discount_pct <= {max_discount_pct}, original_amount_paise).\n"
        "   - Stop calling / opt-out -> 'dnc_opt_out'.\n"
        "   - Thank you / ok / goodbye AFTER a payment link, promise, or plan was ALREADY confirmed above -> 'none' with a warm 1-sentence closing.\n"
        "4. Spoken rupee amounts in reply_text MUST match skill_args.\n"
        "5. Keep reply_text to 1-2 natural spoken sentences in the customer's language.\n\n"
        "Respond ONLY with JSON:\n"
        '{"intent": str, "sentiment": str, "reply_text": str, '
        '"recommended_skill": one of ["generate_upi_qr_intent","send_whatsapp_nudges","log_promise_to_pay",'
        '"offer_discount_link","offer_payment_plan","switch_payment_rail","pause_subscription_grace","schedule_smart_retry",'
        '"escalate_to_human","dnc_opt_out","none"], "skill_args": dict}'
    )

    if settings.GEMINI_API_KEY:
        try:
            import httpx

            model = settings.GEMINI_MODEL or "gemini-3-flash-preview"
            if settings.GEMINI_API_KEY.startswith("AQ."):
                url = f"https://aiplatform.googleapis.com/v1beta1/publishers/google/models/{model}:generateContent"
            else:
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
            gen_cfg: dict[str, Any] = {
                "temperature": 0.2,
                "maxOutputTokens": 1024,
                "responseMimeType": "application/json",
            }
            if "gemini-3" in model:
                gen_cfg["thinkingConfig"] = {"thinkingLevel": "MINIMAL"}

            async with httpx.AsyncClient(timeout=20.0) as client:
                resp = await client.post(
                    url,
                    params={"key": settings.GEMINI_API_KEY},
                    json={
                        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                        "generationConfig": gen_cfg,
                    },
                )
                resp.raise_for_status()
                data = resp.json()
            parts = (data.get("candidates") or [{}])[0].get("content", {}).get("parts") or []
            raw = "".join(p.get("text", "") for p in parts if not p.get("thought"))
            parsed = json.loads(raw or "{}")
            if parsed.get("reply_text") and parsed.get("recommended_skill"):
                return enforce_voice_guardrails(
                    parsed,
                    amount_paise=amount_paise,
                    max_discount_pct=max_discount_pct,
                    customer_name=customer_name,
                    persona=persona,
                )
        except Exception as exc:
            logger.warning("Gemini voice turn fallback triggered: %s", exc)

    if settings.GROQ_API_KEY:
        try:
            from groq import Groq

            client = Groq(api_key=settings.GROQ_API_KEY)
            resp = client.chat.completions.create(
                model=settings.GROQ_MODEL,
                messages=[{"role": "user", "content": prompt}],
                temperature=0.2,
                max_tokens=260,
                response_format={"type": "json_object"},
            )
            parsed = json.loads(resp.choices[0].message.content or "{}")
            if parsed.get("reply_text") and parsed.get("recommended_skill"):
                return enforce_voice_guardrails(
                    parsed,
                    amount_paise=amount_paise,
                    max_discount_pct=max_discount_pct,
                    customer_name=customer_name,
                    persona=persona,
                )
        except Exception as exc:
            logger.warning("Groq voice turn fallback triggered: %s", exc)

    return analyze_customer_utterance_deterministic(
        utterance=utterance,
        customer_name=customer_name,
        amount_paise=amount_paise,
        persona=persona,
    )
