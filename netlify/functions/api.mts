import crypto from "node:crypto";
import type { Config, Context } from "@netlify/functions";
import { getStore } from "@netlify/blobs";

// ── Types ────────────────────────────────────────────────────────────────────

interface Customer {
  id: string;
  merchant_id: string;
  name: string;
  email: string;
  phone: string;
  do_not_contact: boolean;
}

interface RiskCase {
  id: string;
  merchant_id: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  source_type: string;
  source_id: string | null;
  amount_paise: number | null;
  diagnosis_code: string | null;
  diagnosis_confidence: number | null;
  risk_score: number | null;
  status: string;
  attempts_count: number;
  created_at: string;
  resolved_at: string | null;
}

interface AgentAction {
  id: string;
  merchant_id: string;
  risk_case_id: string;
  tool_name: string;
  input_json: Record<string, unknown> | null;
  reasoning_summary: string | null;
  policy_check_result: string | null;
  policy_check_reason: string | null;
  output_json: Record<string, unknown> | null;
  status: string;
  created_at: string;
}

interface AuditEntry {
  id: string;
  merchant_id: string;
  actor: string;
  action: string;
  target_id: string | null;
  detail: string | null;
  prev_hash: string | null;
  hash: string;
  created_at: string;
}

interface PolicyRecord {
  id: string;
  key: string;
  value: Record<string, unknown>;
  updated_at: string;
}

interface LedgerEntry {
  id: string;
  risk_case_id: string;
  amount_recovered: number;
  attributed_at: string;
}

interface PromiseRecord {
  id: string;
  risk_case_id: string;
  promised_date: string;
  promised_amount: number;
  status: string;
}

interface DemoState {
  merchant: {
    merchant_id: string;
    name: string;
    mode: string;
  };
  customers: Customer[];
  cases: RiskCase[];
  actions: AgentAction[];
  audit: AuditEntry[];
  policies: PolicyRecord[];
  ledger: LedgerEntry[];
  promises: PromiseRecord[];
  daily_spend_usd: number;
}

// ── 16 Recovery Skills Catalog ───────────────────────────────────────────────

const SKILL_REGISTRY = [
  {
    id: "create_payment_link",
    name: "Create Razorpay payment link",
    category: "Payment",
    channel: "Razorpay Link",
    description: "Generate a hosted Razorpay payment link with auto-expiry and send to the customer.",
    diagnoses: ["insufficient_funds", "bank_declined", "technical_error", "price_hesitation", "payment_method_friction", "first_time_failure"],
    requires_approval: false,
    contact_hours_gated: false,
    estimated_lift_pct: 34,
  },
  {
    id: "generate_upi_qr_intent",
    name: "Generate UPI deep-link & QR intent",
    category: "Payment",
    channel: "UPI Intent",
    description: "Create an instant BHIM/GPay/PhonePe UPI deep-link URI with zero card-network friction.",
    diagnoses: ["bank_declined", "payment_method_friction", "technical_error", "insufficient_funds", "first_time_failure"],
    requires_approval: false,
    contact_hours_gated: false,
    estimated_lift_pct: 42,
  },
  {
    id: "offer_discount_link",
    name: "Offer capped discount link",
    category: "Retention",
    channel: "Razorpay Link",
    description: "Issue a one-time payment link with a merchant-capped incentive for price-sensitive drop-offs.",
    diagnoses: ["price_hesitation", "repeat_abandoner"],
    requires_approval: false,
    contact_hours_gated: false,
    estimated_lift_pct: 39,
  },
  {
    id: "switch_payment_rail",
    name: "Recommend alternate payment rail",
    category: "Payment",
    channel: "Checkout Switch",
    description: "Shift failing card or netbanking flows onto instant UPI Autopay or RuPay fallback rails.",
    diagnoses: ["card_expired", "bank_declined", "payment_method_friction", "technical_error"],
    requires_approval: false,
    contact_hours_gated: false,
    estimated_lift_pct: 31,
  },
  {
    id: "resend_invoice",
    name: "Resend Razorpay invoice",
    category: "Billing",
    channel: "Invoice",
    description: "Re-dispatch the itemized GST invoice and payment button for early overdue accounts.",
    diagnoses: ["early_overdue"],
    requires_approval: false,
    contact_hours_gated: false,
    estimated_lift_pct: 28,
  },
  {
    id: "send_mandate_update_link",
    name: "Send UPI/NACH mandate update",
    category: "Billing",
    channel: "Mandate Auth",
    description: "Send a compliant Razorpay auth link so the customer can re-authorize an expired e-mandate.",
    diagnoses: ["mandate_expired", "recurring_failure"],
    requires_approval: false,
    contact_hours_gated: false,
    estimated_lift_pct: 44,
  },
  {
    id: "place_voice_recovery_call",
    name: "Place neural voice recovery call",
    category: "Voice",
    channel: "Neural Voice",
    description: "Initiate an empathetic Indian-accent neural voice call that negotiates payment or sends UPI links live.",
    diagnoses: ["insufficient_funds", "card_expired", "price_hesitation", "recurring_failure", "early_overdue", "first_time_failure"],
    requires_approval: false,
    contact_hours_gated: true,
    estimated_lift_pct: 47,
  },
  {
    id: "send_whatsapp_nudges",
    name: "Send WhatsApp recovery nudge",
    category: "Outreach",
    channel: "WhatsApp",
    description: "Deliver an approved WhatsApp Business interactive button template with a 1-tap Pay Now action.",
    diagnoses: ["insufficient_funds", "price_hesitation", "payment_method_friction", "repeat_abandoner", "first_time_failure", "early_overdue"],
    requires_approval: false,
    contact_hours_gated: true,
    estimated_lift_pct: 38,
  },
  {
    id: "send_recovery_email",
    name: "Send recovery email",
    category: "Outreach",
    channel: "Email",
    description: "Send a plain-language, personalized recovery email summarizing the invoice and retry button.",
    diagnoses: ["insufficient_funds", "card_expired", "bank_declined", "technical_error", "customer_cancelled", "price_hesitation", "repeat_abandoner", "first_time_failure", "recurring_failure", "early_overdue"],
    requires_approval: false,
    contact_hours_gated: true,
    estimated_lift_pct: 21,
  },
  {
    id: "send_recovery_sms",
    name: "Send recovery SMS",
    category: "Outreach",
    channel: "SMS",
    description: "Send a concise DLT-compliant SMS alert under 160 characters with a short payment URL.",
    diagnoses: ["insufficient_funds", "card_expired", "payment_method_friction", "first_time_failure"],
    requires_approval: false,
    contact_hours_gated: true,
    estimated_lift_pct: 19,
  },
  {
    id: "schedule_smart_retry",
    name: "Schedule payday-aware smart retry",
    category: "Intelligence",
    channel: "Scheduler",
    description: "Queue an automated reminder/link drop aligned with Indian salary credit windows (1st/7th/10 AM IST).",
    diagnoses: ["insufficient_funds", "technical_error", "bank_declined", "first_time_failure"],
    requires_approval: false,
    contact_hours_gated: false,
    estimated_lift_pct: 33,
  },
  {
    id: "run_churn_risk_scoring",
    name: "Score churn & recovery propensity",
    category: "Intelligence",
    channel: "Risk Engine",
    description: "Evaluate customer LTV, prior recovery velocity, and dispute likelihood before picking an incentive.",
    diagnoses: ["repeat_abandoner", "recurring_failure", "chronic_late_payer", "disputed_likely", "price_hesitation"],
    requires_approval: false,
    contact_hours_gated: false,
    estimated_lift_pct: 24,
  },
  {
    id: "pause_subscription_grace",
    name: "Grant 7-day subscription grace pause",
    category: "Retention",
    channel: "Subscription",
    description: "Prevent involuntary churn by extending service access for 7 days while the customer updates billing.",
    diagnoses: ["recurring_failure", "card_expired", "mandate_expired"],
    requires_approval: false,
    contact_hours_gated: false,
    estimated_lift_pct: 36,
  },
  {
    id: "offer_payment_plan",
    name: "Propose split installment plan",
    category: "Retention",
    channel: "Approval Queue",
    description: "Draft a 2- or 3-part split payment schedule for high-ticket overdue invoices (requires human sign-off).",
    diagnoses: ["chronic_late_payer", "recurring_failure", "disputed_likely"],
    requires_approval: true,
    contact_hours_gated: false,
    estimated_lift_pct: 41,
  },
  {
    id: "log_promise_to_pay",
    name: "Record promise to pay",
    category: "Governance",
    channel: "Promise Ledger",
    description: "Commit a customer's stated payment date and amount into the Promise Ledger and pause dunning.",
    diagnoses: ["customer_cancelled", "repeat_abandoner", "early_overdue", "insufficient_funds"],
    requires_approval: false,
    contact_hours_gated: false,
    estimated_lift_pct: 52,
  },
  {
    id: "escalate_to_human",
    name: "Escalate to human specialist",
    category: "Governance",
    channel: "Human Queue",
    description: "Route high-risk, disputed, or policy-capped accounts to a relationship manager with full context.",
    diagnoses: ["disputed_likely", "chronic_late_payer", "customer_cancelled"],
    requires_approval: false,
    contact_hours_gated: false,
    estimated_lift_pct: 29,
  },
];

const DEFAULT_PLAYBOOK: Record<string, string[]> = {
  insufficient_funds: ["place_voice_recovery_call", "generate_upi_qr_intent", "schedule_smart_retry", "send_whatsapp_nudges", "create_payment_link", "send_recovery_email", "send_recovery_sms", "log_promise_to_pay"],
  card_expired: ["switch_payment_rail", "place_voice_recovery_call", "pause_subscription_grace", "send_recovery_email", "send_recovery_sms"],
  bank_declined: ["generate_upi_qr_intent", "switch_payment_rail", "create_payment_link", "schedule_smart_retry", "send_recovery_email"],
  technical_error: ["schedule_smart_retry", "generate_upi_qr_intent", "create_payment_link", "switch_payment_rail", "send_recovery_email"],
  customer_cancelled: ["send_recovery_email", "log_promise_to_pay", "escalate_to_human"],
  price_hesitation: ["offer_discount_link", "place_voice_recovery_call", "send_whatsapp_nudges", "create_payment_link", "run_churn_risk_scoring", "send_recovery_email"],
  payment_method_friction: ["generate_upi_qr_intent", "switch_payment_rail", "send_whatsapp_nudges", "create_payment_link", "send_recovery_sms"],
  repeat_abandoner: ["run_churn_risk_scoring", "send_whatsapp_nudges", "offer_discount_link", "send_recovery_email", "log_promise_to_pay"],
  first_time_failure: ["send_whatsapp_nudges", "generate_upi_qr_intent", "create_payment_link", "place_voice_recovery_call", "schedule_smart_retry", "send_recovery_email", "send_recovery_sms"],
  recurring_failure: ["pause_subscription_grace", "place_voice_recovery_call", "send_mandate_update_link", "run_churn_risk_scoring", "send_recovery_email", "offer_payment_plan"],
  mandate_expired: ["send_mandate_update_link", "pause_subscription_grace"],
  early_overdue: ["resend_invoice", "send_whatsapp_nudges", "place_voice_recovery_call", "log_promise_to_pay", "send_recovery_email"],
  chronic_late_payer: ["run_churn_risk_scoring", "offer_payment_plan", "escalate_to_human"],
  disputed_likely: ["run_churn_risk_scoring", "escalate_to_human", "offer_payment_plan"],
  _default: ["send_whatsapp_nudges", "create_payment_link", "send_recovery_email", "escalate_to_human"],
};

const VOICE_PERSONAS = [
  { id: "en-IN-NeerjaNeural", name: "Neerja", language: "English (India)", style: "Warm, conversational, empathetic", sample_line: "Hi, this is Neerja calling from Kinetix Cloud regarding your recent invoice." },
  { id: "en-IN-PrabhatNeural", name: "Prabhat", language: "English (India)", style: "Calm, concise, executive", sample_line: "Hello, Prabhat here from billing support with a quick payment link update." },
  { id: "hi-IN-SwaraNeural", name: "Swara", language: "Hindi / Hinglish", style: "Friendly, reassuring, clear", sample_line: "Namaste, main Swara bol rahi hoon Kinetix billing desk se." },
  { id: "hi-IN-MadhurNeural", name: "Madhur", language: "Hindi / Hinglish", style: "Steady, polite, solution-focused", sample_line: "Namaste, main Madhur hoon. Aapke pending payment ke liye ek quick UPI link share karna tha." },
];

const TONES = [
  { id: "empathetic", label: "Empathetic" },
  { id: "plain", label: "Plain" },
  { id: "firm", label: "Firm" },
];

// ── Audit Hash Chain Helpers ─────────────────────────────────────────────────

function computeAuditHash(actor: string, action: string, targetId: string | null, createdAt: string, prevHash: string | null): string {
  const payload = [actor, action, targetId ?? "", createdAt, prevHash ?? ""].join("|");
  return crypto.createHash("sha256").update(payload).digest("hex");
}

function appendAudit(state: DemoState, actor: string, action: string, targetId: string | null, detail: string | null): AuditEntry {
  const latest = state.audit[0];
  const prevHash = latest ? latest.hash : null;
  let nowMs = Date.now();
  if (latest) {
    const prevMs = Date.parse(latest.created_at);
    if (nowMs <= prevMs) nowMs = prevMs + 1;
  }
  const createdAt = new Date(nowMs).toISOString();
  const hash = computeAuditHash(actor, action, targetId, createdAt, prevHash);
  const entry: AuditEntry = {
    id: crypto.randomUUID(),
    merchant_id: state.merchant.merchant_id,
    actor,
    action,
    target_id: targetId,
    detail,
    prev_hash: prevHash,
    hash,
    created_at: createdAt,
  };
  state.audit.unshift(entry);
  return entry;
}

function verifyAuditChain(state: DemoState): { chain_valid: boolean; message: string } {
  const asc = [...state.audit].reverse();
  let prevHash: string | null = null;
  for (const entry of asc) {
    const expected = computeAuditHash(entry.actor, entry.action, entry.target_id, entry.created_at, prevHash);
    if (expected !== entry.hash) {
      return { chain_valid: false, message: `Chain broken at entry ${entry.id}` };
    }
    prevHash = entry.hash;
  }
  return { chain_valid: true, message: `Chain verified for ${asc.length} entries` };
}

// ── Seed Initial Demo State ──────────────────────────────────────────────────

function createInitialSeedState(): DemoState {
  const merchantId = "80f8f956-569a-4506-afee-cbb0412252c7";
  const now = Date.now();
  const hourMs = 3600 * 1000;
  const dayMs = 24 * hourMs;

  const customersSeed: Array<[string, string, string, boolean]> = [
    ["Aarav Mehta", "aarav.mehta@finscale.in", "+919820114422", false],
    ["Priya Nair", "priya.nair@kaverilabs.in", "+919845229910", false],
    ["Rohan Deshmukh", "rohan@punecommerce.co.in", "+919765401188", false],
    ["Ananya Iyer", "ananya@madrasdesign.in", "+919840912345", false],
    ["Vikramaditya Rao", "vikram@hyderabadops.in", "+919949118822", false],
    ["Sneha Kulkarni", "sneha@bharatpayops.in", "+919822334455", false],
    ["Kabir Malhotra", "kabir@delhilogistics.in", "+919811223344", false],
    ["Meera Krishnan", "meera.k@kochidigital.in", "+919895001122", true],
  ];

  const customers: Customer[] = customersSeed.map(([name, email, phone, do_not_contact], idx) => ({
    id: `10000000-0000-4000-8000-00000000000${idx + 1}`,
    merchant_id: merchantId,
    name,
    email,
    phone,
    do_not_contact,
  }));

  const policiesMap: Record<string, Record<string, unknown>> = {
    max_actions_per_case: { v: 5 },
    cooldown_hours: { v: 0 },
    contact_hours_start: { v: 0 },
    contact_hours_end: { v: 24 },
    max_discount_pct: { v: 15 },
    max_agent_spend_per_day: { v: 25.0 },
    dnc_respect: { v: true },
    diagnosis_playbook: DEFAULT_PLAYBOOK,
  };

  const policies: PolicyRecord[] = Object.entries(policiesMap).map(([key, value], idx) => ({
    id: `20000000-0000-4000-8000-00000000000${idx + 1}`,
    key,
    value,
    updated_at: new Date(now - 2 * dayMs).toISOString(),
  }));

  const state: DemoState = {
    merchant: { merchant_id: merchantId, name: "Kinetix Cloud India", mode: "test" },
    customers,
    cases: [],
    actions: [],
    audit: [],
    policies,
    ledger: [],
    promises: [],
    daily_spend_usd: 0.0031,
  };

  const casesSpec: Array<{
    custIdx: number;
    sourceType: string;
    sourceId: string;
    amt: number;
    diag: string;
    conf: number;
    risk: number;
    status: string;
    attempts: number;
    daysAgo: number;
    resolvedHours: number | null;
    skillName: string | null;
    skillOut: Record<string, unknown> | null;
  }> = [
      { custIdx: 0, sourceType: "payment_failure", sourceId: "pay_Q8xK21mN9a", amt: 1499900, diag: "insufficient_funds", conf: 0.96, risk: 0.42, status: "recovered", attempts: 1, daysAgo: 9, resolvedHours: 6, skillName: "generate_upi_qr_intent", skillOut: { intent_id: "upi_demo_01", upi_uri: "upi://pay?pa=kinetix.recover@okaxis&am=14999.00&cu=INR", status: "generated" } },
      { custIdx: 1, sourceType: "subscription", sourceId: "sub_K9pL44xQ1w", amt: 2499900, diag: "mandate_expired", conf: 0.95, risk: 0.51, status: "recovered", attempts: 1, daysAgo: 7, resolvedHours: 14, skillName: "send_mandate_update_link", skillOut: { subscription_id: "sub_K9pL44xQ1w", auth_link: "https://rzp.io/sub/K9pL44xQ1w", status: "sent" } },
      { custIdx: 2, sourceType: "dropoff", sourceId: "ord_R7mN82cV4z", amt: 899900, diag: "price_hesitation", conf: 0.79, risk: 0.58, status: "recovered", attempts: 2, daysAgo: 6, resolvedHours: 18, skillName: "offer_discount_link", skillOut: { short_url: "https://rzp.io/i/save899", discount_pct: 10, discounted_amount_paise: 809910, status: "created" } },
      { custIdx: 3, sourceType: "overdue_invoice", sourceId: "inv_M4vB19tP6y", amt: 3200000, diag: "early_overdue", conf: 0.87, risk: 0.36, status: "recovered", attempts: 1, daysAgo: 5, resolvedHours: 11, skillName: "resend_invoice", skillOut: { invoice_id: "inv_M4vB19tP6y", sent_to: "ananya@madrasdesign.in", status: "issued" } },
      { custIdx: 4, sourceType: "payment_failure", sourceId: "pay_T2wZ77nH3k", amt: 4800000, diag: "bank_declined", conf: 0.90, risk: 0.49, status: "recovered", attempts: 1, daysAgo: 4, resolvedHours: 9, skillName: "switch_payment_rail", skillOut: { from_rail: "card", to_rail: "upi_intent", checkout_url: "https://rzp.io/i/upi-T2wZ", status: "switched" } },
      { custIdx: 5, sourceType: "payment_failure", sourceId: "pay_B5cF91jD8q", amt: 1199900, diag: "insufficient_funds", conf: 0.94, risk: 0.62, status: "monitoring", attempts: 1, daysAgo: 2, resolvedHours: null, skillName: "place_voice_recovery_call", skillOut: { call_id: "call_demo_neerja01", persona: "en-IN-NeerjaNeural", tone: "empathetic", status: "completed_greeting" } },
      { custIdx: 6, sourceType: "subscription", sourceId: "sub_W3nH65yR2m", amt: 1850000, diag: "card_expired", conf: 0.97, risk: 0.55, status: "monitoring", attempts: 1, daysAgo: 2, resolvedHours: null, skillName: "pause_subscription_grace", skillOut: { grace_days: 7, grace_until: new Date(now + 5 * dayMs).toISOString().slice(0, 10), status: "grace_active" } },
      { custIdx: 0, sourceType: "dropoff", sourceId: "ord_P6kL12mX9v", amt: 649900, diag: "payment_method_friction", conf: 0.74, risk: 0.41, status: "monitoring", attempts: 1, daysAgo: 1, resolvedHours: null, skillName: "send_whatsapp_nudges", skillOut: { template_name: "revrecover_upi_1tap", message_preview: "Hi Aarav, settle your ₹6,499 payment in 1 tap via UPI.", status: "delivered" } },
      { custIdx: 1, sourceType: "payment_failure", sourceId: "pay_J8rT43vN5b", amt: 1599900, diag: "technical_error", conf: 0.85, risk: 0.34, status: "diagnosed", attempts: 0, daysAgo: 1, resolvedHours: null, skillName: null, skillOut: null },
      { custIdx: 2, sourceType: "subscription", sourceId: "sub_H2xM79qC4d", amt: 2999900, diag: "recurring_failure", conf: 0.88, risk: 0.71, status: "diagnosed", attempts: 0, daysAgo: 0, resolvedHours: null, skillName: null, skillOut: null },
      { custIdx: 4, sourceType: "overdue_invoice", sourceId: "inv_D9pS31kW7f", amt: 4500000, diag: "disputed_likely", conf: 0.72, risk: 0.84, status: "escalated", attempts: 1, daysAgo: 3, resolvedHours: null, skillName: "escalate_to_human", skillOut: { status: "escalated", reason: "High-value ₹45,000 invoice disputed by enterprise procurement" } },
      { custIdx: 7, sourceType: "payment_failure", sourceId: "pay_N1zQ58bL3g", amt: 499900, diag: "customer_cancelled", conf: 0.95, risk: 0.67, status: "closed_unrecovered", attempts: 0, daysAgo: 8, resolvedHours: null, skillName: null, skillOut: null },
    ];

  casesSpec.forEach((spec, idx) => {
    const cust = customers[spec.custIdx];
    const createdAt = new Date(now - spec.daysAgo * dayMs - 3 * hourMs).toISOString();
    const resolvedAt = spec.resolvedHours !== null ? new Date(Date.parse(createdAt) + spec.resolvedHours * hourMs).toISOString() : null;
    const caseId = `30000000-0000-4000-8000-0000000000${String(idx + 1).padStart(2, "0")}`;

    const c: RiskCase = {
      id: caseId,
      merchant_id: merchantId,
      customer_id: cust.id,
      customer_name: cust.name,
      customer_email: cust.email,
      customer_phone: cust.phone,
      source_type: spec.sourceType,
      source_id: spec.sourceId,
      amount_paise: spec.amt,
      diagnosis_code: spec.diag,
      diagnosis_confidence: spec.conf,
      risk_score: spec.risk,
      status: spec.status,
      attempts_count: spec.attempts,
      created_at: createdAt,
      resolved_at: resolvedAt,
    };
    state.cases.push(c);

    appendAudit(state, "system", "risk_case.diagnosed", caseId, `${cust.name} · ${spec.diag} (confidence ${Math.round(spec.conf * 100)}%)`);

    if (spec.skillName && spec.skillOut) {
      const actionStatus = spec.skillName === "escalate_to_human" ? "escalated" : "executed";
      const act: AgentAction = {
        id: crypto.randomUUID(),
        merchant_id: merchantId,
        risk_case_id: caseId,
        tool_name: spec.skillName,
        input_json: { amount_paise: spec.amt },
        reasoning_summary: `Selected ${spec.skillName.replace(/_/g, " ")} for ${spec.diag.replace(/_/g, " ")}.`,
        policy_check_result: actionStatus === "executed" ? "approved" : "escalated",
        policy_check_reason: actionStatus === "executed" ? "All policy checks passed" : "Escalated to human queue",
        output_json: spec.skillOut,
        status: actionStatus,
        created_at: new Date(Date.parse(createdAt) + 120_000).toISOString(),
      };
      state.actions.unshift(act);
      appendAudit(state, "agent", `action.executed.${spec.skillName}`, caseId, `${cust.name}: ${spec.skillName} completed`);

      if (spec.status === "recovered") {
        state.ledger.push({
          id: crypto.randomUUID(),
          risk_case_id: caseId,
          amount_recovered: spec.amt,
          attributed_at: resolvedAt ?? createdAt,
        });
        appendAudit(state, "attribution", "case.recovered", caseId, `Attributed ₹${(spec.amt / 100).toLocaleString("en-IN")} recovered via ${spec.skillName}`);
      }
    } else if (cust.do_not_contact) {
      appendAudit(state, "policy_engine", "policy.dnc_block", caseId, `Skipped outreach for DNC customer ${cust.name}`);
    }
  });

  state.cases.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  return state;
}

// ── State Persistence via @netlify/blobs (with safe memory fallback) ─────────

let memoryFallbackState: DemoState | null = null;
const BLOB_KEY = "demo-state-v2";

async function loadState(): Promise<DemoState> {
  try {
    const store = getStore({ name: "revrecover-state", consistency: "strong" });
    const existing = (await store.get(BLOB_KEY, { type: "json", consistency: "strong" })) as DemoState | null;
    if (existing && existing.merchant) {
      return existing;
    }
    const seeded = createInitialSeedState();
    await store.setJSON(BLOB_KEY, seeded);
    return seeded;
  } catch {
    if (!memoryFallbackState) memoryFallbackState = createInitialSeedState();
    return memoryFallbackState;
  }
}

async function saveState(state: DemoState): Promise<void> {
  memoryFallbackState = state;
  try {
    const store = getStore({ name: "revrecover-state", consistency: "strong" });
    await store.setJSON(BLOB_KEY, state);
  } catch {
    // Running locally without blobs context falls back cleanly to memory
  }
}

// ── Domain Logic Helpers ─────────────────────────────────────────────────────

function formatINR(paise: number | null | undefined): string {
  return `₹${Math.round((paise ?? 0) / 100).toLocaleString("en-IN")}`;
}

function getPolicyVal(state: DemoState, key: string, fallback: unknown): unknown {
  const row = state.policies.find((p) => p.key === key);
  if (!row) return fallback;
  return "v" in row.value ? row.value.v : row.value;
}

function diagnoseFailure(errorCode: string, errorReason: string): { code: string; confidence: number; reasoning: string } {
  const upper = (errorCode || "").toUpperCase();
  if (upper.includes("INSUFFICIENT_FUNDS") || errorReason.toLowerCase().includes("insufficient")) {
    return { code: "insufficient_funds", confidence: 0.96, reasoning: `Matched ${errorCode}` };
  }
  if (upper.includes("EXPIRY") || upper.includes("EXPIRED") || errorReason.toLowerCase().includes("expired")) {
    return { code: "card_expired", confidence: 0.96, reasoning: `Matched ${errorCode}` };
  }
  if (upper.includes("CANCELLED")) {
    return { code: "customer_cancelled", confidence: 0.95, reasoning: `Matched ${errorCode}` };
  }
  if (upper.includes("GATEWAY") || upper.includes("SERVER_ERROR")) {
    return { code: "technical_error", confidence: 0.85, reasoning: `Matched ${errorCode}` };
  }
  return { code: "bank_declined", confidence: 0.88, reasoning: `Matched ${errorCode || "bank decline"}` };
}

function defaultArgsForSkill(state: DemoState, skillId: string, riskCase: RiskCase): Record<string, unknown> {
  const amount = riskCase.amount_paise ?? 249900;
  const cName = riskCase.customer_name ?? "Customer";
  const amtText = formatINR(amount);
  const maxDisc = Number(getPolicyVal(state, "max_discount_pct", 10) ?? 10);
  const promisedDate = new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10);

  switch (skillId) {
    case "create_payment_link":
      return { amount_paise: amount, description: `Recovery payment for ${riskCase.source_id ?? riskCase.id.slice(0, 8)}` };
    case "generate_upi_qr_intent":
      return { amount_paise: amount, upi_app_hint: "gpay" };
    case "offer_discount_link":
      return { original_amount_paise: amount, discount_pct: Math.min(10, maxDisc) };
    case "switch_payment_rail":
      return { from_rail: "card", to_rail: "upi_intent" };
    case "resend_invoice":
      return { razorpay_invoice_id: riskCase.source_id ?? `inv_${riskCase.id.slice(0, 8)}` };
    case "send_mandate_update_link":
      return { subscription_id: riskCase.source_id ?? `sub_${riskCase.id.slice(0, 8)}` };
    case "place_voice_recovery_call":
      return { persona: "en-IN-NeerjaNeural", tone: "empathetic" };
    case "send_whatsapp_nudges":
      return { template_name: "revrecover_upi_1tap", message_preview: `Hi ${cName}, settle your ${amtText} payment safely via UPI in 10 seconds.` };
    case "send_recovery_email":
      return { subject: `Quick link to settle your ${amtText} payment`, body_summary: `One-click Razorpay & UPI retry link for ${amtText}.` };
    case "send_recovery_sms":
      return { message: `Hi ${cName.split(" ")[0]}, retry your ${amtText} payment safely: https://rzp.io/i/${riskCase.id.slice(0, 8)}` };
    case "schedule_smart_retry":
      return { retry_window: "tomorrow_10am_ist", reason: `Aligned to banking clearance peak for ${riskCase.diagnosis_code ?? "payment"}` };
    case "run_churn_risk_scoring":
      return { signals: `diagnosis=${riskCase.diagnosis_code}, attempts=${riskCase.attempts_count}, amount=${amtText}` };
    case "pause_subscription_grace":
      return { grace_days: 7 };
    case "offer_payment_plan":
      return { plan_summary: `Split ${amtText} across 2 monthly UPI installments.`, installments: 2 };
    case "log_promise_to_pay":
      return { promised_date: promisedDate, promised_amount_paise: amount };
    default:
      return { reason: `Specialist review for ${riskCase.diagnosis_code ?? "case"} (${amtText})` };
  }
}

function checkPolicyAndExecute(
  state: DemoState,
  riskCase: RiskCase,
  customer: Customer | undefined,
  skillId: string,
  inputJson: Record<string, unknown>,
  actor: string,
  reasoning: string,
): AgentAction {
  const actId = crypto.randomUUID();
  const nowIso = new Date().toISOString();

  const makeDenied = (actionStatus: string, reason: string, auditAction: string): AgentAction => {
    const act: AgentAction = {
      id: actId,
      merchant_id: state.merchant.merchant_id,
      risk_case_id: riskCase.id,
      tool_name: skillId,
      input_json: inputJson,
      reasoning_summary: reasoning,
      policy_check_result: actionStatus,
      policy_check_reason: reason,
      output_json: null,
      status: actionStatus,
      created_at: nowIso,
    };
    state.actions.unshift(act);
    appendAudit(state, "policy_engine", auditAction, riskCase.id, `${skillId}: ${reason}`);
    if (actionStatus === "escalated") riskCase.status = "escalated";
    return act;
  };

  if (customer?.do_not_contact) {
    return makeDenied("skipped_dnc", "Customer is on do-not-contact list", "policy.dnc_block");
  }

  const isHuman = actor === "human";
  const isVoice = actor === "voice_agent";

  const playbook = (getPolicyVal(state, "diagnosis_playbook", DEFAULT_PLAYBOOK) as Record<string, string[]>) || DEFAULT_PLAYBOOK;
  const diag = riskCase.diagnosis_code ?? "unknown";
  const allowed = playbook[diag] ?? playbook._default;
  if (!isHuman && !isVoice && allowed && !allowed.includes(skillId)) {
    return makeDenied("denied", `Skill '${skillId}' is not in allowed playbook for '${diag}'`, "policy.playbook_block");
  }

  const maxAttempts = Number(getPolicyVal(state, "max_actions_per_case", 5) ?? 5);
  if (!isHuman && riskCase.attempts_count >= maxAttempts) {
    return makeDenied("escalated", `Attempt cap reached (${riskCase.attempts_count}/${maxAttempts})`, "policy.attempt_cap");
  }

  const priorFailed = state.actions.filter((a) => a.risk_case_id === riskCase.id && ["failed", "denied"].includes(a.status)).length;
  if (!isHuman && !isVoice && priorFailed >= 2) {
    return makeDenied("escalated", `Auto-escalation: ${priorFailed} prior failed/denied actions`, "policy.auto_escalate");
  }

  const cooldownHours = Number(getPolicyVal(state, "cooldown_hours", 0) ?? 0);
  if (customer && cooldownHours > 0) {
    const sinceMs = Date.now() - cooldownHours * 3600_000;
    const recent = state.actions.find(
      (a) =>
        ["executed", "approved"].includes(a.status) &&
        Date.parse(a.created_at) >= sinceMs &&
        state.cases.find((c) => c.id === a.risk_case_id)?.customer_id === customer.id,
    );
    if (recent) {
      return makeDenied("denied", `Cooldown active (${cooldownHours}h window)`, "policy.cooldown_block");
    }
  }

  const contactGated = ["send_recovery_email", "send_recovery_sms", "send_whatsapp_nudges", "place_voice_recovery_call"];
  if (contactGated.includes(skillId)) {
    const istDate = new Date(Date.now() + 330 * 60_000);
    const istHour = istDate.getUTCHours();
    const start = Number(getPolicyVal(state, "contact_hours_start", 0) ?? 0);
    const end = Number(getPolicyVal(state, "contact_hours_end", 24) ?? 24);
    if (!(istHour >= start && istHour < end)) {
      return makeDenied("denied", `Contact hours: blocked at ${istHour}h IST (allowed ${start}–${end}h)`, "policy.contact_hours_block");
    }
  }

  if (!isHuman && skillId === "offer_payment_plan") {
    return makeDenied("escalated", "Tool 'offer_payment_plan' always requires human approval", "policy.requires_approval");
  }

  appendAudit(state, actor, "policy.approved", riskCase.id, `Skill '${skillId}' approved for case ${riskCase.id}`);

  // Execute tool output
  const amountPaise = Number(inputJson.amount_paise ?? riskCase.amount_paise ?? 249900);
  const shortRef = riskCase.id.slice(0, 8);
  let output: Record<string, unknown> = { status: "executed" };

  if (skillId === "create_payment_link") {
    output = { id: `plink_${crypto.randomUUID().slice(0, 10)}`, short_url: `https://rzp.io/i/${shortRef}`, amount_paise: amountPaise, currency: "INR", status: "created" };
  } else if (skillId === "generate_upi_qr_intent") {
    const rupees = (amountPaise / 100).toFixed(2);
    output = { intent_id: `upi_${crypto.randomUUID().slice(0, 10)}`, upi_uri: `upi://pay?pa=kinetix.recover@okaxis&pn=Kinetix%20Cloud%20India&tr=RRA${shortRef.toUpperCase()}&am=${rupees}&cu=INR`, preferred_app: inputJson.upi_app_hint ?? "gpay", amount_paise: amountPaise, status: "generated" };
  } else if (skillId === "offer_discount_link") {
    const orig = Number(inputJson.original_amount_paise ?? amountPaise);
    const disc = Number(inputJson.discount_pct ?? 10);
    output = { short_url: `https://rzp.io/i/save${shortRef.slice(0, 6)}`, original_amount_paise: orig, discount_pct: disc, discounted_amount_paise: Math.round(orig * (1 - disc / 100)), status: "created" };
  } else if (skillId === "switch_payment_rail") {
    output = { status: "switched", from_rail: inputJson.from_rail ?? "card", to_rail: inputJson.to_rail ?? "upi_intent", checkout_url: `https://rzp.io/i/upi-${shortRef}` };
  } else if (skillId === "resend_invoice") {
    output = { invoice_id: inputJson.razorpay_invoice_id ?? riskCase.source_id, sent_to: riskCase.customer_email, status: "issued" };
  } else if (skillId === "send_mandate_update_link") {
    const subId = String(inputJson.subscription_id ?? riskCase.source_id ?? `sub_${shortRef}`);
    output = { subscription_id: subId, auth_link: `https://rzp.io/sub/${subId}`, status: "sent" };
  } else if (skillId === "place_voice_recovery_call") {
    output = { call_id: `call_${crypto.randomUUID().slice(0, 10)}`, persona: inputJson.persona ?? "en-IN-NeerjaNeural", tone: inputJson.tone ?? "empathetic", to_phone: riskCase.customer_phone, script: inputJson.script ?? undefined, fallback_tts: true, status: "completed_greeting" };
  } else if (skillId === "send_whatsapp_nudges") {
    output = { message_id: `wamid.${crypto.randomUUID().slice(0, 12)}`, to_phone: riskCase.customer_phone, template_name: inputJson.template_name ?? "revrecover_upi_1tap", message_preview: inputJson.message_preview, status: "delivered" };
  } else if (skillId === "send_recovery_email" || skillId === "send_recovery_sms") {
    output = { status: "dispatched", channel: skillId, payload: inputJson };
  } else if (skillId === "schedule_smart_retry") {
    const win = String(inputJson.retry_window ?? "tomorrow_10am_ist");
    const lower = win.toLowerCase();
    const istOffsetMs = 330 * 60_000;
    const nowIst = new Date(Date.now() + istOffsetMs);
    let scheduledUtc: Date;
    if (lower.includes("reconcile") || lower.includes("15m")) {
      scheduledUtc = new Date(Date.now() + 15 * 60_000);
    } else if (lower.includes("1st") || lower.includes("salary") || lower.includes("first") || lower.includes("7th")) {
      const targetDay = lower.includes("7th") ? 7 : 1;
      let y = nowIst.getUTCFullYear();
      let m = nowIst.getUTCMonth();
      let candIstMs = Date.UTC(y, m, targetDay, 10, 0, 0);
      if (candIstMs <= nowIst.getTime()) {
        m += 1;
        if (m > 11) { m = 0; y += 1; }
        candIstMs = Date.UTC(y, m, targetDay, 10, 0, 0);
      }
      scheduledUtc = new Date(candIstMs - istOffsetMs);
    } else {
      const tomIstMs = Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth(), nowIst.getUTCDate() + 1, 10, 0, 0);
      scheduledUtc = new Date(tomIstMs - istOffsetMs);
    }
    output = { job_id: `retry_${crypto.randomUUID().slice(0, 8)}`, retry_window: win, scheduled_for_utc: scheduledUtc.toISOString(), status: "scheduled" };
  } else if (skillId === "run_churn_risk_scoring") {
    const score = riskCase.risk_score ?? 0.64;
    output = { churn_probability: score, risk_band: score >= 0.7 ? "high" : score >= 0.4 ? "medium" : "low", status: "scored" };
  } else if (skillId === "pause_subscription_grace") {
    const days = Number(inputJson.grace_days ?? 7);
    output = { grace_days: days, grace_until: new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10), status: "grace_active" };
  } else if (skillId === "log_promise_to_pay") {
    const pDate = String(inputJson.promised_date ?? new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10));
    const pAmt = Number(inputJson.promised_amount_paise ?? amountPaise);
    state.promises.push({ id: crypto.randomUUID(), risk_case_id: riskCase.id, promised_date: pDate, promised_amount: pAmt, status: "pending" });
    output = { status: "logged", promised_date: pDate, promised_amount_paise: pAmt };
  } else if (skillId === "offer_payment_plan") {
    const rawCount = Number(inputJson.installments ?? 2);
    const installments = Math.max(2, Math.min(12, Number.isFinite(rawCount) ? Math.trunc(rawCount) : 2));
    const basePaise = Math.floor(amountPaise / installments);
    const remainder = amountPaise - basePaise * installments;
    const schedule = Array.from({ length: installments }, (_, idx) => ({
      installment_no: idx + 1,
      due_date: new Date(Date.now() + (3 + idx * 30) * 86400_000).toISOString().slice(0, 10),
      amount_paise: basePaise + (idx === 0 ? remainder : 0),
      status: "scheduled",
    }));
    const summary = String(
      inputJson.plan_summary ?? `Split ${formatINR(amountPaise)} across ${installments} monthly UPI installments with 0% interest.`,
    );
    output = {
      plan_id: `plan_${crypto.randomUUID().slice(0, 10)}`,
      status: actor === "human" ? "approved_and_sent" : "queued_for_approval",
      approval_mode: actor === "human" ? "human_operator" : "requires_human_approval",
      total_amount_paise: amountPaise,
      installments,
      per_installment_paise: basePaise,
      interest_rate_pct: 0,
      plan_summary: summary,
      payment_link: `https://rzp.io/i/plan-${shortRef}`,
      sent_to: [riskCase.customer_email ?? "customer@example.in", riskCase.customer_phone ?? "+919820000000"],
      schedule,
    };
  } else if (skillId === "escalate_to_human") {
    output = { status: "escalated", reason: inputJson.reason ?? "Escalated" };
  }

  riskCase.attempts_count += 1;
  riskCase.status = skillId === "escalate_to_human" ? "escalated" : "monitoring";

  const act: AgentAction = {
    id: actId,
    merchant_id: state.merchant.merchant_id,
    risk_case_id: riskCase.id,
    tool_name: skillId,
    input_json: inputJson,
    reasoning_summary: reasoning,
    policy_check_result: "approved",
    policy_check_reason: "All policy checks passed",
    output_json: output,
    status: "executed",
    created_at: nowIso,
  };
  state.actions.unshift(act);
  appendAudit(state, actor, `action.executed.${skillId}`, riskCase.id, JSON.stringify(output).slice(0, 400));
  return act;
}

function buildVoiceOpening(merchantName: string, customerName: string | null, amountPaise: number | null, diag: string | null, persona: string, tone: string) {
  const first = (customerName || "there").split(" ")[0];
  const amt = formatINR(amountPaise);
  const agentName = VOICE_PERSONAS.find((p) => p.id === persona)?.name ?? "Neerja";
  const isHindi = persona.startsWith("hi-IN");
  const reasonMap: Record<string, string> = {
    insufficient_funds: "the bank returned an insufficient balance code on the first attempt",
    card_expired: "the saved card appears to have expired",
    bank_declined: "your bank declined the card transaction",
    price_hesitation: "you paused right at checkout",
    mandate_expired: "your UPI Autopay mandate needs a quick re-approval",
    early_overdue: "the latest invoice is a couple of days past its due date",
    recurring_failure: "your subscription renewal didn't go through automatically",
  };
  const reason = reasonMap[diag ?? ""] ?? "the payment didn't complete";

  let script = "";
  if (isHindi) {
    script = `Namaste ${first} ji, main ${agentName} bol rahi hoon ${merchantName} billing desk se. Aapka ${amt} ka payment complete nahi ho paaya kyunki ${reason}. Kya main aapko abhi ek instant UPI link WhatsApp kar doon, ya aap kisi aur date par pay karna chahenge?`;
  } else if (tone === "firm") {
    script = `Hello ${first}, this is ${agentName} from ${merchantName}. Your ${amt} invoice is pending because ${reason}. We can clear this in ten seconds over UPI or schedule a confirmed payment date to keep your account active.`;
  } else {
    script = `Hi ${first}, ${agentName} calling from ${merchantName}. I noticed your ${amt} payment didn't go through because ${reason}. No stress at all. Would you like me to text a one-tap UPI link right now, or schedule this for payday?`;
  }

  return {
    script,
    suggested_replies: [
      "Send me a UPI link on WhatsApp",
      "I can pay on Friday after salary credit",
      "My card expired, can we switch to UPI?",
      "Can I get a small discount or 7-day grace?",
      "Please stop calling me",
    ],
  };
}

function analyzeUtterance(utterance: string, customerName: string | null, amountPaise: number | null, persona: string) {
  const text = utterance.toLowerCase();
  const first = (customerName || "there").split(" ")[0];
  const amt = formatINR(amountPaise);
  const isHindi = persona.startsWith("hi-IN");
  const promisedDate = new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10);

  if (["stop", "don't call", "do not call", "dnc", "unsubscribe", "mat call", "band"].some((k) => text.includes(k))) {
    return {
      intent: "dnc_request",
      sentiment: "negative",
      reply_text: isHindi
        ? `Bilkul ${first} ji, maine aapka number do-not-contact par mark kar diya hai.`
        : `Understood, ${first}. I've marked your number as do-not-contact immediately and paused all automated reminders.`,
      recommended_skill: "dnc_opt_out",
      skill_args: { reason: "Customer requested opt-out during voice call" },
    };
  }
  if (["human", "manager", "dispute", "refund", "wrong", "fraud", "agent", "person"].some((k) => text.includes(k))) {
    return {
      intent: "human_handoff",
      sentiment: "concerned",
      reply_text: `Got it, ${first}. I'm routing your ${amt} case to a senior billing specialist with all call notes.`,
      recommended_skill: "escalate_to_human",
      skill_args: { reason: `Customer requested human review: ${utterance.slice(0, 100)}` },
    };
  }
  if (["discount", "expensive", "cost", "budget", "kam", "off", "waive"].some((k) => text.includes(k))) {
    return {
      intent: "discount_request",
      sentiment: "hesitant",
      reply_text: `I completely understand, ${first}. I've generated a one-time 10% courtesy link for ${amt} so you can settle smoothly.`,
      recommended_skill: "offer_discount_link",
      skill_args: { original_amount_paise: amountPaise ?? 249900, discount_pct: 10 },
    };
  }
  if (["grace", "pause", "hold", "extension", "extend", "ruk"].some((k) => text.includes(k))) {
    return {
      intent: "grace_pause",
      sentiment: "relieved",
      reply_text: `No problem, ${first}. I've activated a 7-day subscription grace window on your account so access stays uninterrupted.`,
      recommended_skill: "pause_subscription_grace",
      skill_args: { grace_days: 7 },
    };
  }
  if (["friday", "tomorrow", "kal", "salary", "payday", "next week", "monday", "promise", "date", "later"].some((k) => text.includes(k))) {
    return {
      intent: "promise_to_pay",
      sentiment: "cooperative",
      reply_text: `Perfect, ${first}. I've logged your promise to pay ${amt} by ${promisedDate} and paused reminders until then.`,
      recommended_skill: "log_promise_to_pay",
      skill_args: { promised_date: promisedDate, promised_amount_paise: amountPaise ?? 249900 },
    };
  }
  if (["card", "expired", "switch", "declined", "bank", "limit"].some((k) => text.includes(k))) {
    return {
      intent: "rail_switch",
      sentiment: "cooperative",
      reply_text: `That happens often with cards, ${first}. I've switched your checkout rail to instant UPI Intent for ${amt}.`,
      recommended_skill: "switch_payment_rail",
      skill_args: { from_rail: "card", to_rail: "upi_intent" },
    };
  }
  if (["whatsapp", "nudge", "message", "text"].some((k) => text.includes(k))) {
    return {
      intent: "whatsapp_link",
      sentiment: "positive",
      reply_text: `Done, ${first}. I just pushed an interactive WhatsApp payment message for ${amt} with a one-tap Pay Now button.`,
      recommended_skill: "send_whatsapp_nudges",
      skill_args: { template_name: "revrecover_upi_1tap", message_preview: `Hi ${first}, complete your ${amt} payment securely in 1 tap via UPI.` },
    };
  }
  return {
    intent: "upi_link_request",
    sentiment: "positive",
    reply_text: isHindi
      ? `Bilkul ${first} ji, maine aapke liye ${amt} ka fresh UPI link generate kar diya hai.`
      : `Right away, ${first}. I've generated a fresh ${amt} UPI deep-link for GPay, PhonePe, or Paytm and queued it to your phone.`,
    recommended_skill: "generate_upi_qr_intent",
    skill_args: { amount_paise: amountPaise ?? 249900, upi_app_hint: "gpay" },
  };
}

// ── HTTP Router ──────────────────────────────────────────────────────────────

async function callGeminiJson<T>(systemPrompt: string, userPrompt: string): Promise<T | null> {
  const apiKey = Netlify.env.get("GEMINI_API_KEY");
  if (!apiKey) return null;
  const model = Netlify.env.get("GEMINI_MODEL") || "gemini-3-flash-preview";
  const url = apiKey.startsWith("AQ.")
    ? `https://aiplatform.googleapis.com/v1beta1/publishers/google/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`
    : `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const genConfig: Record<string, unknown> = {
    temperature: 0.1,
    maxOutputTokens: 2048,
    responseMimeType: "application/json",
  };
  if (model.includes("gemini-3")) {
    genConfig.thinkingConfig = { thinkingLevel: "MINIMAL" };
  }

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        generationConfig: genConfig,
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
    };
    const raw = (data.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => !p.thought)
      .map((p) => p.text ?? "")
      .join("");
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function planActionWithGeminiOrFallback(
  state: DemoState,
  riskCase: RiskCase,
): Promise<{ skillId: string; args: Record<string, unknown>; reasoning: string }> {
  const playbook = (getPolicyVal(state, "diagnosis_playbook", DEFAULT_PLAYBOOK) as Record<string, string[]>) || DEFAULT_PLAYBOOK;
  const diag = riskCase.diagnosis_code ?? "_default";
  const candidates = playbook[diag] ?? playbook._default;

  const sysPrompt =
    `You are the main revenue recovery orchestrator for ${state.merchant.name}. ` +
    `Pick ONE skill ID from [${SKILL_REGISTRY.map((s) => s.id).join(", ")}] and return ONLY JSON ` +
    `{"tool": string, "args": object, "reasoning": string}.`;
  const userPrompt =
    `Case ${riskCase.id}: source=${riskCase.source_type}, amount=${formatINR(riskCase.amount_paise)}, ` +
    `diagnosis=${diag}, attempts=${riskCase.attempts_count}, allowed_for_diagnosis=${candidates.join(", ")}.`;

  const llm = await callGeminiJson<{ tool?: string; args?: Record<string, unknown>; reasoning?: string }>(
    sysPrompt,
    userPrompt,
  );
  if (llm?.tool && SKILL_REGISTRY.some((s) => s.id === llm.tool)) {
    return {
      skillId: llm.tool,
      args: { ...defaultArgsForSkill(state, llm.tool, riskCase), ...(llm.args ?? {}) },
      reasoning: llm.reasoning || `Gemini selected '${llm.tool.replace(/_/g, " ")}' for ${diag.replace(/_/g, " ")}.`,
    };
  }

  const skillId = candidates[Math.min(riskCase.attempts_count, candidates.length - 1)] ?? "escalate_to_human";
  return {
    skillId,
    args: defaultArgsForSkill(state, skillId, riskCase),
    reasoning: `Selected '${skillId.replace(/_/g, " ")}' for ${diag.replace(/_/g, " ")} (attempt #${riskCase.attempts_count + 1}).`,
  };
}

function jsonResponse(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export default async (req: Request, _context: Context): Promise<Response> => {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api/, "").replace(/^\/\.netlify\/functions\/api/, "") || "/";
  const method = req.method.toUpperCase();

  if (method === "GET" && path === "/health") {
    return jsonResponse({ status: "ok", service: "revenue-recovery-agent", runtime: "netlify-functions", version: "2.0.0" });
  }

  const state = await loadState();

  // ── Merchants ──────────────────────────────────────────────────────────────
  if (method === "GET" && path === "/merchants/active") {
    const geminiConfigured = Boolean(Netlify.env.get("GEMINI_API_KEY"));
    const geminiModel = Netlify.env.get("GEMINI_MODEL") || "gemini-3-flash-preview";
    const groqConfigured = Boolean(Netlify.env.get("GROQ_API_KEY"));
    const aiEngine = geminiConfigured
      ? `Gemini (${geminiModel})`
      : groqConfigured
        ? "Groq (Llama 3.3)"
        : "Local Policy Planner (Netlify)";
    return jsonResponse({
      merchant_id: state.merchant.merchant_id,
      name: state.merchant.name,
      mode: state.merchant.mode,
      demo_mode: true,
      ai_engine: aiEngine,
      voice_engine: "Web Speech Neural Voice (Hosted)",
    });
  }

  // ── Skills ─────────────────────────────────────────────────────────────────
  if (method === "GET" && path === "/skills") {
    const counts: Record<string, number> = {};
    for (const act of state.actions) {
      counts[act.tool_name] = (counts[act.tool_name] ?? 0) + 1;
    }
    return jsonResponse({
      total_skills: SKILL_REGISTRY.length,
      skills: SKILL_REGISTRY.map((s) => ({ ...s, executions: counts[s.id] ?? 0 })),
      playbook: DEFAULT_PLAYBOOK,
    });
  }

  // ── Metrics ────────────────────────────────────────────────────────────────
  if (method === "GET" && path === "/metrics/recovery") {
    const days = Number(url.searchParams.get("days") ?? "30");
    const sinceMs = Date.now() - days * 86400_000;
    const inWindow = state.cases.filter((c) => Date.parse(c.created_at) >= sinceMs);

    const statusCounts: Record<string, number> = {};
    for (const c of inWindow) statusCounts[c.status] = (statusCounts[c.status] ?? 0) + 1;
    const total = inWindow.length;
    const recovered = statusCounts.recovered ?? 0;

    const totalRecoveredPaise = state.ledger
      .filter((l) => Date.parse(l.attributed_at) >= sinceMs)
      .reduce((acc, l) => acc + l.amount_recovered, 0);

    const totalAtRiskPaise = inWindow
      .filter((c) => ["detected", "diagnosed", "action_taken", "monitoring", "escalated"].includes(c.status))
      .reduce((acc, c) => acc + (c.amount_paise ?? 0), 0);

    const durations = inWindow
      .filter((c) => c.status === "recovered" && c.resolved_at)
      .map((c) => (Date.parse(c.resolved_at!) - Date.parse(c.created_at)) / 86400_000)
      .filter((d) => d >= 0);
    const avgDays = durations.length ? Math.round((durations.reduce((a, b) => a + b, 0) / durations.length) * 10) / 10 : null;

    const diagMap = new Map<string, { total: number; recovered: number }>();
    for (const c of inWindow) {
      const code = c.diagnosis_code ?? "unknown";
      const cur = diagMap.get(code) ?? { total: 0, recovered: 0 };
      cur.total += 1;
      if (c.status === "recovered") cur.recovered += 1;
      diagMap.set(code, cur);
    }
    const byDiagnosis = Array.from(diagMap.entries())
      .map(([diagnosis_code, counts]) => ({
        diagnosis_code,
        total: counts.total,
        recovered: counts.recovered,
        recovery_rate_pct: counts.total ? Math.round((counts.recovered / counts.total) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.total - a.total);

    const toolMap = new Map<string, number>();
    for (const act of state.actions) {
      if (act.status === "executed" && Date.parse(act.created_at) >= sinceMs) {
        toolMap.set(act.tool_name, (toolMap.get(act.tool_name) ?? 0) + 1);
      }
    }
    const byTool = Array.from(toolMap.entries())
      .map(([tool, count]) => ({ tool, count }))
      .sort((a, b) => b.count - a.count);

    return jsonResponse({
      total_cases: total,
      recovered_cases: recovered,
      escalated_cases: statusCounts.escalated ?? 0,
      closed_unrecovered_cases: statusCounts.closed_unrecovered ?? 0,
      monitoring_cases: statusCounts.monitoring ?? 0,
      recovery_rate_pct: total ? Math.round((recovered / total) * 1000) / 10 : 0,
      total_at_risk_paise: totalAtRiskPaise,
      total_recovered_paise: totalRecoveredPaise,
      avg_recovery_days: avgDays,
      by_diagnosis: byDiagnosis,
      by_tool: byTool,
    });
  }

  // ── Cases ──────────────────────────────────────────────────────────────────
  if (method === "GET" && path === "/cases") {
    const statusFilter = url.searchParams.get("status");
    const sourceFilter = url.searchParams.get("source_type");
    const filtered = state.cases.filter((c) => {
      if (statusFilter && c.status !== statusFilter) return false;
      if (sourceFilter && c.source_type !== sourceFilter) return false;
      return true;
    });
    return jsonResponse(filtered);
  }

  if (method === "POST" && path === "/cases/simulate-failure") {
    const body = (await req.json()) as Record<string, unknown>;
    const email = String(body.customer_email ?? "demo@example.in");
    let customer = state.customers.find((c) => c.email === email);
    if (!customer) {
      customer = {
        id: crypto.randomUUID(),
        merchant_id: state.merchant.merchant_id,
        name: String(body.customer_name ?? "Demo Customer"),
        email,
        phone: String(body.customer_phone ?? "+919820998877"),
        do_not_contact: false,
      };
      state.customers.push(customer);
    }

    const amountPaise = Math.max(100, Number(body.amount_paise ?? 1499900));
    const errCode = String(body.error_code ?? "BAD_REQUEST_ERROR.PAYMENT_INSUFFICIENT_FUNDS");
    const errReason = String(body.error_reason ?? "Insufficient balance");
    const diag = diagnoseFailure(errCode, errReason);
    const newCase: RiskCase = {
      id: crypto.randomUUID(),
      merchant_id: state.merchant.merchant_id,
      customer_id: customer.id,
      customer_name: customer.name,
      customer_email: customer.email,
      customer_phone: customer.phone,
      source_type: String(body.source_type ?? "payment_failure"),
      source_id: `pay_sim_${crypto.randomUUID().slice(0, 10)}`,
      amount_paise: amountPaise,
      diagnosis_code: diag.code,
      diagnosis_confidence: diag.confidence,
      risk_score: Math.round(Math.min(0.95, 0.35 + (amountPaise / 5_000_000) * 0.4) * 100) / 100,
      status: "diagnosed",
      attempts_count: 0,
      created_at: new Date().toISOString(),
      resolved_at: null,
    };
    state.cases.unshift(newCase);
    appendAudit(state, "system", "risk_case.diagnosed", newCase.id, `${customer.name} · ${diag.code} (${diag.reasoning})`);

    let action: AgentAction | null = null;
    if (body.auto_run_agent !== false) {
      const planned = await planActionWithGeminiOrFallback(state, newCase);
      action = checkPolicyAndExecute(state, newCase, customer, planned.skillId, planned.args, "agent", planned.reasoning);
    }
    await saveState(state);
    return jsonResponse({ case: newCase, action });
  }

  const caseMatch = path.match(/^\/cases\/([^/]+)$/);
  if (method === "GET" && caseMatch) {
    const found = state.cases.find((c) => c.id === caseMatch[1]);
    return found ? jsonResponse(found) : jsonResponse({ detail: "Case not found" }, 404);
  }

  const runAgentMatch = path.match(/^\/cases\/([^/]+)\/run-agent$/);
  if (method === "POST" && runAgentMatch) {
    const c = state.cases.find((x) => x.id === runAgentMatch[1]);
    if (!c) return jsonResponse({ detail: "Case not found" }, 404);
    const customer = state.customers.find((cu) => cu.id === c.customer_id);
    const planned = await planActionWithGeminiOrFallback(state, c);
    const action = checkPolicyAndExecute(
      state,
      c,
      customer,
      planned.skillId,
      planned.args,
      "agent",
      planned.reasoning,
    );
    await saveState(state);
    return jsonResponse({ case: c, action });
  }

  const execSkillMatch = path.match(/^\/cases\/([^/]+)\/execute-skill$/);
  if (method === "POST" && execSkillMatch) {
    const c = state.cases.find((x) => x.id === execSkillMatch[1]);
    if (!c) return jsonResponse({ detail: "Case not found" }, 404);
    const body = (await req.json()) as { skill_id: string; input_json?: Record<string, unknown> };
    if (!SKILL_REGISTRY.some((s) => s.id === body.skill_id)) {
      return jsonResponse({ detail: `Unknown skill '${body.skill_id}'` }, 400);
    }
    const customer = state.customers.find((cu) => cu.id === c.customer_id);
    const baseArgs = defaultArgsForSkill(state, body.skill_id, c);
    let reasoning = `Executed '${body.skill_id.replace(/_/g, " ")}' manually from console.`;
    if (!body.input_json) {
      const skillMeta = SKILL_REGISTRY.find((s) => s.id === body.skill_id);
      const llmPayload = await callGeminiJson<{ args?: Record<string, unknown>; reasoning?: string }>(
        `Generate realistic JSON args and 1-sentence reasoning for skill '${body.skill_id}' (${skillMeta?.description ?? ""}). Return ONLY JSON: {"args": object, "reasoning": string}.`,
        `Customer: ${c.customer_name ?? "Customer"}, Email: ${c.customer_email ?? ""}, Amount: ${formatINR(c.amount_paise)} (${c.amount_paise ?? 249900} paise), Diagnosis: ${c.diagnosis_code ?? "payment_failure"}.`,
      );
      if (llmPayload?.args) Object.assign(baseArgs, llmPayload.args);
      if (llmPayload?.reasoning) reasoning = llmPayload.reasoning;
    }
    const args = { ...baseArgs, ...(body.input_json ?? {}) };
    const action = checkPolicyAndExecute(
      state,
      c,
      customer,
      body.skill_id,
      args,
      "human",
      reasoning,
    );
    await saveState(state);
    return jsonResponse({ case: c, action });
  }

  const recoverMatch = path.match(/^\/cases\/([^/]+)\/mark-recovered$/);
  if (method === "POST" && recoverMatch) {
    const c = state.cases.find((x) => x.id === recoverMatch[1]);
    if (!c) return jsonResponse({ detail: "Case not found" }, 404);
    const nowIso = new Date().toISOString();
    const amt = c.amount_paise ?? 249900;
    c.status = "recovered";
    c.resolved_at = nowIso;
    state.ledger.push({ id: crypto.randomUUID(), risk_case_id: c.id, amount_recovered: amt, attributed_at: nowIso });
    appendAudit(state, "attribution", "case.recovered", c.id, `Attributed ${formatINR(amt)} recovered`);
    await saveState(state);
    return jsonResponse({ status: "recovered", case_id: c.id, amount_recovered: amt });
  }

  const escalateMatch = path.match(/^\/cases\/([^/]+)\/escalate$/);
  if (method === "POST" && escalateMatch) {
    const c = state.cases.find((x) => x.id === escalateMatch[1]);
    if (!c) return jsonResponse({ detail: "Case not found" }, 404);
    c.status = "escalated";
    c.resolved_at = new Date().toISOString();
    appendAudit(state, "human", "case.manually_escalated", c.id, null);
    await saveState(state);
    return jsonResponse({ status: "escalated", case_id: c.id });
  }

  // ── Actions ────────────────────────────────────────────────────────────────
  const actionsMatch = path.match(/^\/actions\/cases\/([^/]+)\/actions$/);
  if (method === "GET" && actionsMatch) {
    return jsonResponse(state.actions.filter((a) => a.risk_case_id === actionsMatch[1]));
  }

  // ── Policies ───────────────────────────────────────────────────────────────
  if (method === "GET" && path === "/policies") {
    return jsonResponse([...state.policies].sort((a, b) => a.key.localeCompare(b.key)));
  }

  const policyMatch = path.match(/^\/policies\/([^/]+)$/);
  if (method === "PUT" && policyMatch) {
    const key = decodeURIComponent(policyMatch[1]);
    const body = (await req.json()) as { value: Record<string, unknown> };
    let policy = state.policies.find((p) => p.key === key);
    if (policy) {
      policy.value = body.value;
      policy.updated_at = new Date().toISOString();
    } else {
      policy = { id: crypto.randomUUID(), key, value: body.value, updated_at: new Date().toISOString() };
      state.policies.push(policy);
    }
    appendAudit(state, "human", `policy.updated.${key}`, null, JSON.stringify(body.value).slice(0, 200));
    await saveState(state);
    return jsonResponse(policy);
  }

  // ── Audit ──────────────────────────────────────────────────────────────────
  if (method === "GET" && path === "/audit") {
    const targetId = url.searchParams.get("target_id");
    const items = targetId
      ? state.audit.filter((e) => e.target_id === targetId)
      : state.audit;
    return jsonResponse(items.slice(0, 100));
  }

  if (method === "GET" && path === "/audit/verify-chain") {
    return jsonResponse(verifyAuditChain(state));
  }

  // ── Voice Agent ────────────────────────────────────────────────────────────
  if (method === "GET" && path === "/voice/personas") {
    return jsonResponse({
      engine: "Web Speech Indian Neural Voice (Hosted)",
      personas: VOICE_PERSONAS,
      tones: TONES,
    });
  }

  if (method === "POST" && path === "/voice/start-call") {
    const body = (await req.json()) as { case_id: string; persona?: string; tone?: string };
    const c = state.cases.find((x) => x.id === body.case_id);
    if (!c) return jsonResponse({ detail: "Risk case not found" }, 404);
    const customer = state.customers.find((cu) => cu.id === c.customer_id);
    if (customer?.do_not_contact) {
      appendAudit(state, "voice_agent", "voice.call.blocked_dnc", c.id, `Blocked outbound voice call to DNC customer ${customer.id}`);
      await saveState(state);
      return jsonResponse({ detail: "Customer is on the Do-Not-Contact list. Policy Engine blocked outbound voice call." }, 409);
    }
    const callId = `call_${crypto.randomUUID().slice(0, 10)}`;
    const persona = body.persona ?? "en-IN-NeerjaNeural";
    const tone = body.tone ?? "empathetic";
    const fallbackOpen = buildVoiceOpening(state.merchant.name, c.customer_name, c.amount_paise, c.diagnosis_code, persona, tone);
    const llmOpen = await callGeminiJson<{ script?: string; suggested_replies?: string[] }>(
      "You are an Indian fintech voice recovery specialist. Return ONLY JSON: {script: string (2 concise spoken sentences), suggested_replies: string[] (5 short customer reply options)}.",
      `Merchant: ${state.merchant.name}, Customer: ${c.customer_name ?? "Customer"}, Amount: ${formatINR(c.amount_paise)}, Diagnosis: ${c.diagnosis_code ?? "payment_failure"}, Persona: ${persona}, Tone: ${tone}.`,
    );
    const script = llmOpen?.script?.trim() || fallbackOpen.script;
    const suggested_replies = Array.isArray(llmOpen?.suggested_replies) && llmOpen.suggested_replies.length >= 3 ? llmOpen.suggested_replies.slice(0, 5) : fallbackOpen.suggested_replies;
    appendAudit(state, "voice_agent", "voice.call.started", c.id, `Call ${callId} started with ${persona} (${tone})`);
    await saveState(state);
    return jsonResponse({
      call_id: callId,
      case_id: c.id,
      customer_name: c.customer_name ?? "Customer",
      amount_paise: c.amount_paise,
      persona,
      tone,
      script,
      audio_url: null,
      fallback_tts: true,
      suggested_replies,
    });
  }

  if (method === "POST" && path === "/voice/respond") {
    const body = (await req.json()) as { case_id: string; call_id?: string | null; utterance: string; persona?: string; tone?: string };
    const c = state.cases.find((x) => x.id === body.case_id);
    if (!c) return jsonResponse({ detail: "Risk case not found" }, 404);
    const customer = state.customers.find((cu) => cu.id === c.customer_id);
    const persona = body.persona ?? "en-IN-NeerjaNeural";
    const llmTurn = await callGeminiJson<{
      intent?: string;
      sentiment?: string;
      reply_text?: string;
      recommended_skill?: string;
      skill_args?: Record<string, unknown>;
    }>(
      "You are an Indian fintech voice recovery orchestrator. Respond ONLY with JSON: {intent, sentiment, reply_text, recommended_skill, skill_args}.",
      `Customer: ${c.customer_name ?? "Customer"}, Amount: ${formatINR(c.amount_paise)}, Diagnosis: ${c.diagnosis_code ?? "payment_failure"}. Customer said: ${JSON.stringify(body.utterance)}. Allowed skills: generate_upi_qr_intent, send_whatsapp_nudges, log_promise_to_pay, offer_discount_link, switch_payment_rail, pause_subscription_grace, schedule_smart_retry, escalate_to_human, dnc_opt_out.`,
    );
    const fallbackTurn = analyzeUtterance(body.utterance, c.customer_name, c.amount_paise, persona);
    const analysis =
      llmTurn?.reply_text && llmTurn?.recommended_skill
        ? {
          intent: llmTurn.intent ?? fallbackTurn.intent,
          sentiment: llmTurn.sentiment ?? fallbackTurn.sentiment,
          reply_text: llmTurn.reply_text,
          recommended_skill: llmTurn.recommended_skill,
          skill_args: llmTurn.skill_args ?? fallbackTurn.skill_args,
        }
        : fallbackTurn;
    let actionResult: Record<string, unknown> = {};

    if (analysis.recommended_skill === "dnc_opt_out") {
      if (customer) customer.do_not_contact = true;
      c.status = "closed_unrecovered";
      appendAudit(state, "voice_agent", "customer.dnc_opted_out", c.id, `Customer requested opt-out during call: ${body.utterance.slice(0, 120)}`);
      actionResult = { status: "dnc_updated", do_not_contact: true };
    } else {
      const act = checkPolicyAndExecute(
        state,
        c,
        customer,
        analysis.recommended_skill,
        analysis.skill_args,
        "voice_agent",
        `Voice agent detected intent '${analysis.intent}' (${analysis.sentiment}) and triggered ${analysis.recommended_skill}.`,
      );
      actionResult = {
        action_id: act.id,
        status: act.status,
        policy_check_result: act.policy_check_result,
        policy_check_reason: act.policy_check_reason,
        output: act.output_json,
      };
    }
    await saveState(state);
    return jsonResponse({
      call_id: body.call_id ?? null,
      reply_text: analysis.reply_text,
      audio_url: null,
      fallback_tts: true,
      detected_intent: analysis.intent,
      sentiment: analysis.sentiment,
      triggered_skill: analysis.recommended_skill,
      action_result: actionResult,
      case_status: c.status,
    });
  }

  if (method === "POST" && path === "/voice/speak") {
    return jsonResponse({ audio_url: null, fallback_tts: true });
  }

  // ── Payments (Checkout Lab) ────────────────────────────────────────────────
  if (method === "POST" && path === "/payments/create-order") {
    const body = (await req.json()) as { amount: number; currency?: string };
    if ((body.amount ?? 0) < 100) return jsonResponse({ detail: "amount must be at least 100 paise (₹1)." }, 422);
    return jsonResponse({
      order_id: `order_demo_${crypto.randomUUID().slice(0, 12)}`,
      amount: body.amount,
      currency: body.currency ?? "INR",
      demo_mode: true,
    });
  }

  if (method === "POST" && path === "/payments/verify-payment") {
    const body = (await req.json()) as { razorpay_payment_id: string };
    return jsonResponse({
      success: true,
      payment_id: body.razorpay_payment_id,
      demo_mode: true,
    });
  }

  return jsonResponse({ detail: `Route not found: ${method} ${path}` }, 404);
};

export const config: Config = {
  path: ["/api", "/api/*"],
};
