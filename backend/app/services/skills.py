"""
Skill registry for RevRecover AI.

Defines all 16 recovery skills available to the autonomous agent and voice studio,
their category, channel, policy flags, diagnosis applicability, and default playbook.
"""

from __future__ import annotations

from typing import TypedDict


class SkillDefinition(TypedDict):
    id: str
    name: str
    category: str
    channel: str
    description: str
    diagnoses: list[str]
    requires_approval: bool
    contact_hours_gated: bool
    estimated_lift_pct: int
    required_args: list[str]
    properties: dict[str, str]


SKILL_REGISTRY: list[SkillDefinition] = [
    # ── Payment & Link Skills ─────────────────────────────────────────────────
    {
        "id": "create_payment_link",
        "name": "Create Razorpay payment link",
        "category": "Payment",
        "channel": "Razorpay Link",
        "description": "Generate a hosted Razorpay payment link with auto-expiry and send to the customer.",
        "diagnoses": ["insufficient_funds", "bank_declined", "technical_error", "price_hesitation", "payment_method_friction", "first_time_failure"],
        "requires_approval": False,
        "contact_hours_gated": False,
        "estimated_lift_pct": 34,
        "required_args": ["amount_paise"],
        "properties": {
            "amount_paise": "integer – Amount in paise (₹1 = 100 paise)",
            "description": "string – optional description",
        },
    },
    {
        "id": "generate_upi_qr_intent",
        "name": "Generate UPI deep-link & QR intent",
        "category": "Payment",
        "channel": "UPI Intent",
        "description": "Create an instant BHIM/GPay/PhonePe UPI deep-link URI with zero card-network friction.",
        "diagnoses": ["bank_declined", "payment_method_friction", "technical_error", "insufficient_funds", "first_time_failure"],
        "requires_approval": False,
        "contact_hours_gated": False,
        "estimated_lift_pct": 42,
        "required_args": ["amount_paise"],
        "properties": {
            "amount_paise": "integer – Amount in paise",
            "upi_app_hint": "string – optional preferred UPI app (gpay, phonepe, paytm)",
        },
    },
    {
        "id": "offer_discount_link",
        "name": "Offer capped discount link",
        "category": "Retention",
        "channel": "Razorpay Link",
        "description": "Issue a one-time payment link with a merchant-capped incentive for price-sensitive drop-offs.",
        "diagnoses": ["price_hesitation", "repeat_abandoner"],
        "requires_approval": False,
        "contact_hours_gated": False,
        "estimated_lift_pct": 39,
        "required_args": ["original_amount_paise", "discount_pct"],
        "properties": {
            "original_amount_paise": "integer",
            "discount_pct": "number – e.g. 10 for 10%",
        },
    },
    {
        "id": "switch_payment_rail",
        "name": "Recommend alternate payment rail",
        "category": "Payment",
        "channel": "Checkout Switch",
        "description": "Shift failing card or netbanking flows onto instant UPI Autopay or RuPay fallback rails.",
        "diagnoses": ["card_expired", "bank_declined", "payment_method_friction", "technical_error"],
        "requires_approval": False,
        "contact_hours_gated": False,
        "estimated_lift_pct": 31,
        "required_args": ["from_rail", "to_rail"],
        "properties": {
            "from_rail": "string – failed rail (card, netbanking)",
            "to_rail": "string – recommended rail (upi_intent, upi_autopay, rupay)",
        },
    },
    {
        "id": "resend_invoice",
        "name": "Resend Razorpay invoice",
        "category": "Billing",
        "channel": "Invoice",
        "description": "Re-dispatch the itemized GST invoice and payment button for early overdue accounts.",
        "diagnoses": ["early_overdue"],
        "requires_approval": False,
        "contact_hours_gated": False,
        "estimated_lift_pct": 28,
        "required_args": ["razorpay_invoice_id"],
        "properties": {"razorpay_invoice_id": "string"},
    },
    {
        "id": "send_mandate_update_link",
        "name": "Send UPI/NACH mandate update",
        "category": "Billing",
        "channel": "Mandate Auth",
        "description": "Send a compliant Razorpay auth link so the customer can re-authorize an expired e-mandate.",
        "diagnoses": ["mandate_expired", "recurring_failure"],
        "requires_approval": False,
        "contact_hours_gated": False,
        "estimated_lift_pct": 44,
        "required_args": ["subscription_id"],
        "properties": {"subscription_id": "string"},
    },
    # ── Outreach & Voice Skills ───────────────────────────────────────────────
    {
        "id": "place_voice_recovery_call",
        "name": "Place neural voice recovery call",
        "category": "Voice",
        "channel": "Neural Voice",
        "description": "Initiate an empathetic Indian-accent neural voice call that negotiates payment or sends UPI links live.",
        "diagnoses": ["insufficient_funds", "card_expired", "price_hesitation", "recurring_failure", "early_overdue", "first_time_failure"],
        "requires_approval": False,
        "contact_hours_gated": True,
        "estimated_lift_pct": 47,
        "required_args": ["persona", "tone"],
        "properties": {
            "persona": "string – e.g. en-IN-NeerjaNeural or hi-IN-SwaraNeural",
            "tone": "string – empathetic | plain | firm",
        },
    },
    {
        "id": "send_whatsapp_nudges",
        "name": "Send WhatsApp recovery nudge",
        "category": "Outreach",
        "channel": "WhatsApp",
        "description": "Deliver an approved WhatsApp Business interactive button template with a 1-tap Pay Now action.",
        "diagnoses": ["insufficient_funds", "price_hesitation", "payment_method_friction", "repeat_abandoner", "first_time_failure", "early_overdue"],
        "requires_approval": False,
        "contact_hours_gated": True,
        "estimated_lift_pct": 38,
        "required_lift": 38,  # type: ignore[typeddict-unknown-key]
        "required_args": ["template_name", "message_preview"],
        "properties": {
            "template_name": "string – approved template slug",
            "message_preview": "string – personalized message text",
        },
    },
    {
        "id": "send_recovery_email",
        "name": "Send recovery email",
        "category": "Outreach",
        "channel": "Email",
        "description": "Send a plain-language, personalized recovery email summarizing the invoice and retry button.",
        "diagnoses": ["insufficient_funds", "card_expired", "bank_declined", "technical_error", "customer_cancelled", "price_hesitation", "repeat_abandoner", "first_time_failure", "recurring_failure", "early_overdue"],
        "requires_approval": False,
        "contact_hours_gated": True,
        "estimated_lift_pct": 21,
        "required_args": ["subject", "body_summary"],
        "properties": {
            "subject": "string",
            "body_summary": "string – Summary of the email body",
        },
    },
    {
        "id": "send_recovery_sms",
        "name": "Send recovery SMS",
        "category": "Outreach",
        "channel": "SMS",
        "description": "Send a concise DLT-compliant SMS alert under 160 characters with a short payment URL.",
        "diagnoses": ["insufficient_funds", "card_expired", "payment_method_friction", "first_time_failure"],
        "requires_approval": False,
        "contact_hours_gated": True,
        "estimated_lift_pct": 19,
        "required_args": ["message"],
        "properties": {"message": "string – max 160 chars"},
    },
    # ── Intelligence & Orchestration Skills ───────────────────────────────────
    {
        "id": "schedule_smart_retry",
        "name": "Schedule payday-aware smart retry",
        "category": "Intelligence",
        "channel": "Scheduler",
        "description": "Queue an automated reminder/link drop aligned with Indian salary credit windows (1st/7th/10 AM IST).",
        "diagnoses": ["insufficient_funds", "technical_error", "bank_declined", "first_time_failure"],
        "requires_approval": False,
        "contact_hours_gated": False,
        "estimated_lift_pct": 33,
        "required_args": ["retry_window", "reason"],
        "properties": {
            "retry_window": "string – e.g. tomorrow_10am_ist or salary_day_1st",
            "reason": "string",
        },
    },
    {
        "id": "run_churn_risk_scoring",
        "name": "Score churn & recovery propensity",
        "category": "Intelligence",
        "channel": "Risk Engine",
        "description": "Evaluate customer LTV, prior recovery velocity, and dispute likelihood before picking an incentive.",
        "diagnoses": ["repeat_abandoner", "recurring_failure", "chronic_late_payer", "disputed_likely", "price_hesitation"],
        "requires_approval": False,
        "contact_hours_gated": False,
        "estimated_lift_pct": 24,
        "required_args": ["signals"],
        "properties": {"signals": "string – key risk indicators evaluated"},
    },
    {
        "id": "pause_subscription_grace",
        "name": "Grant 7-day subscription grace pause",
        "category": "Retention",
        "channel": "Subscription",
        "description": "Prevent involuntary churn by extending service access for 7 days while the customer updates billing.",
        "diagnoses": ["recurring_failure", "card_expired", "mandate_expired"],
        "requires_approval": False,
        "contact_hours_gated": False,
        "estimated_lift_pct": 36,
        "required_args": ["grace_days"],
        "properties": {"grace_days": "integer – days of grace access (default 7)"},
    },
    {
        "id": "offer_payment_plan",
        "name": "Propose split installment plan",
        "category": "Retention",
        "channel": "Approval Queue",
        "description": "Draft a 2- or 3-part split payment schedule for high-ticket overdue invoices (requires human sign-off).",
        "diagnoses": ["chronic_late_payer", "recurring_failure", "disputed_likely"],
        "requires_approval": True,
        "contact_hours_gated": False,
        "estimated_lift_pct": 41,
        "required_args": ["plan_summary"],
        "properties": {
            "plan_summary": "string",
            "installments": "integer – optional",
        },
    },
    {
        "id": "log_promise_to_pay",
        "name": "Record promise to pay",
        "category": "Governance",
        "channel": "Promise Ledger",
        "description": "Commit a customer's stated payment date and amount into the Promise Ledger and pause dunning.",
        "diagnoses": ["customer_cancelled", "repeat_abandoner", "early_overdue", "insufficient_funds"],
        "requires_approval": False,
        "contact_hours_gated": False,
        "estimated_lift_pct": 52,
        "required_args": ["promised_date", "promised_amount_paise"],
        "properties": {
            "promised_date": "string – YYYY-MM-DD",
            "promised_amount_paise": "integer",
        },
    },
    {
        "id": "escalate_to_human",
        "name": "Escalate to human specialist",
        "category": "Governance",
        "channel": "Human Queue",
        "description": "Route high-risk, disputed, or policy-capped accounts to a relationship manager with full context.",
        "diagnoses": ["disputed_likely", "chronic_late_payer", "customer_cancelled"],
        "requires_approval": False,
        "contact_hours_gated": False,
        "estimated_lift_pct": 29,
        "required_args": ["reason"],
        "properties": {"reason": "string"},
    },
]

# Clean extraneous draft key if present
for _s in SKILL_REGISTRY:
    _s.pop("required_lift", None)  # type: ignore[misc]

ALLOWED_TOOLS: list[str] = [skill["id"] for skill in SKILL_REGISTRY]

SKILL_MAP: dict[str, SkillDefinition] = {skill["id"]: skill for skill in SKILL_REGISTRY}

DEFAULT_PLAYBOOK: dict[str, list[str]] = {
    "insufficient_funds": [
        "place_voice_recovery_call",
        "generate_upi_qr_intent",
        "schedule_smart_retry",
        "send_whatsapp_nudges",
        "create_payment_link",
        "send_recovery_email",
        "send_recovery_sms",
        "log_promise_to_pay",
    ],
    "card_expired": [
        "switch_payment_rail",
        "place_voice_recovery_call",
        "pause_subscription_grace",
        "send_recovery_email",
        "send_recovery_sms",
    ],
    "bank_declined": [
        "generate_upi_qr_intent",
        "switch_payment_rail",
        "create_payment_link",
        "schedule_smart_retry",
        "send_recovery_email",
    ],
    "technical_error": [
        "schedule_smart_retry",
        "generate_upi_qr_intent",
        "create_payment_link",
        "switch_payment_rail",
        "send_recovery_email",
    ],
    "customer_cancelled": [
        "send_recovery_email",
        "log_promise_to_pay",
        "escalate_to_human",
    ],
    "price_hesitation": [
        "offer_discount_link",
        "place_voice_recovery_call",
        "send_whatsapp_nudges",
        "create_payment_link",
        "run_churn_risk_scoring",
        "send_recovery_email",
    ],
    "payment_method_friction": [
        "generate_upi_qr_intent",
        "switch_payment_rail",
        "send_whatsapp_nudges",
        "create_payment_link",
        "send_recovery_sms",
    ],
    "repeat_abandoner": [
        "run_churn_risk_scoring",
        "send_whatsapp_nudges",
        "offer_discount_link",
        "send_recovery_email",
        "log_promise_to_pay",
    ],
    "first_time_failure": [
        "send_whatsapp_nudges",
        "generate_upi_qr_intent",
        "create_payment_link",
        "place_voice_recovery_call",
        "schedule_smart_retry",
        "send_recovery_email",
        "send_recovery_sms",
    ],
    "recurring_failure": [
        "pause_subscription_grace",
        "place_voice_recovery_call",
        "send_mandate_update_link",
        "run_churn_risk_scoring",
        "send_recovery_email",
        "offer_payment_plan",
    ],
    "mandate_expired": [
        "send_mandate_update_link",
        "pause_subscription_grace",
    ],
    "early_overdue": [
        "resend_invoice",
        "send_whatsapp_nudges",
        "place_voice_recovery_call",
        "log_promise_to_pay",
        "send_recovery_email",
    ],
    "chronic_late_payer": [
        "run_churn_risk_scoring",
        "offer_payment_plan",
        "escalate_to_human",
    ],
    "disputed_likely": [
        "run_churn_risk_scoring",
        "escalate_to_human",
        "offer_payment_plan",
    ],
    "_default": [
        "send_whatsapp_nudges",
        "create_payment_link",
        "send_recovery_email",
        "escalate_to_human",
    ],
}
