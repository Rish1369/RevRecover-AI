function resolveApiBase(): string {
  const explicit = import.meta.env.VITE_API_BASE_URL
  if (explicit) return explicit
  if (typeof window !== 'undefined') {
    const host = window.location.hostname
    if (host === 'localhost' || host === '127.0.0.1') {
      return 'http://127.0.0.1:8000'
    }
  }
  return '/api'
}

export const API_BASE = resolveApiBase()

async function req<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  })
  if (!res.ok) {
    const err = await res.text()
    throw new Error(`${res.status}: ${err}`)
  }
  return res.json()
}

export interface ActiveMerchant {
  merchant_id: string
  name: string
  mode: string
  demo_mode: boolean
  ai_engine: string
  voice_engine: string
}

export interface RiskCase {
  id: string
  merchant_id: string
  customer_id: string | null
  customer_name: string | null
  customer_email: string | null
  customer_phone: string | null
  source_type: string
  source_id: string | null
  amount_paise: number | null
  diagnosis_code: string | null
  diagnosis_confidence: number | null
  risk_score: number | null
  status: string
  attempts_count: number
  created_at: string
  resolved_at: string | null
}

export interface AgentAction {
  id: string
  risk_case_id: string
  tool_name: string
  input_json: Record<string, unknown> | null
  reasoning_summary: string | null
  policy_check_result: string | null
  policy_check_reason: string | null
  output_json: Record<string, unknown> | null
  status: string
  created_at: string
}

export interface AuditEntry {
  id: string
  actor: string
  action: string
  target_id: string | null
  detail: string | null
  hash: string
  prev_hash: string | null
  created_at: string
}

export interface Policy {
  id: string
  key: string
  value: Record<string, unknown>
  updated_at: string
}

export interface RecoveryMetrics {
  total_cases: number
  recovered_cases: number
  escalated_cases: number
  closed_unrecovered_cases: number
  monitoring_cases: number
  recovery_rate_pct: number
  total_at_risk_paise: number
  total_recovered_paise: number
  avg_recovery_days: number | null
  by_diagnosis: Array<{ diagnosis_code: string; total: number; recovered: number; recovery_rate_pct: number }>
  by_tool: Array<{ tool: string; count: number }>
}

export interface SkillItem {
  id: string
  name: string
  category: string
  channel: string
  description: string
  diagnoses: string[]
  requires_approval: boolean
  contact_hours_gated: boolean
  estimated_lift_pct: number
  executions: number
}

export interface SkillsCatalogResponse {
  total_skills: number
  skills: SkillItem[]
  playbook: Record<string, string[]>
}

export interface VoicePersona {
  id: string
  name: string
  language: string
  style: string
  sample_line: string
}

export interface VoiceStartResponse {
  call_id: string
  case_id: string
  customer_name: string
  amount_paise: number | null
  persona: string
  tone: string
  script: string
  audio_url: string | null
  fallback_tts: boolean
  suggested_replies: string[]
}

export interface VoiceRespondResponse {
  call_id: string | null
  reply_text: string
  audio_url: string | null
  fallback_tts: boolean
  detected_intent: string
  sentiment: string
  triggered_skill: string
  action_result: Record<string, unknown>
  case_status: string
}

export interface SimulateFailureInput {
  merchant_id: string
  customer_name: string
  customer_email: string
  customer_phone: string
  amount_paise: number
  error_code: string
  error_reason: string
  source_type?: string
  auto_run_agent?: boolean
}

export interface CreateOrderResponse {
  order_id: string
  amount: number
  currency: string
  demo_mode?: boolean
}

export interface VerifyPaymentRequest {
  razorpay_order_id: string
  razorpay_payment_id: string
  razorpay_signature: string
}

export interface VerifyPaymentResponse {
  success: boolean
  payment_id: string
  demo_mode?: boolean
}

export function formatINR(paise: number | null | undefined): string {
  const val = (paise ?? 0) / 100
  return `₹${val.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
}

export function parseUtcDate(iso: string): Date {
  if (!iso) return new Date()
  const hasTz = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(iso)
  return new Date(hasTz ? iso : `${iso}Z`)
}

export function resolveAudioUrl(path: string | null | undefined): string | null {
  if (!path) return null
  if (path.startsWith('http')) return path
  return `${API_BASE}${path}`
}

export const api = {
  merchants: {
    active: () => req<ActiveMerchant>('/merchants/active'),
  },
  skills: {
    list: (merchantId?: string) =>
      req<SkillsCatalogResponse>(merchantId ? `/skills?merchant_id=${merchantId}` : '/skills'),
  },
  cases: {
    list: (merchantId: string, params?: { status?: string; source_type?: string }) => {
      const clean: Record<string, string> = { merchant_id: merchantId }
      if (params?.status) clean.status = params.status
      if (params?.source_type) clean.source_type = params.source_type
      const qs = new URLSearchParams(clean).toString()
      return req<RiskCase[]>(`/cases?${qs}`)
    },
    get: (merchantId: string, caseId: string) =>
      req<RiskCase>(`/cases/${caseId}?merchant_id=${merchantId}`),
    simulateFailure: (payload: SimulateFailureInput) =>
      req<{ case: RiskCase; action: AgentAction | null }>('/cases/simulate-failure', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    runAgent: (merchantId: string, caseId: string) =>
      req<{ case: RiskCase; action: AgentAction }>(`/cases/${caseId}/run-agent?merchant_id=${merchantId}`, {
        method: 'POST',
      }),
    executeSkill: (merchantId: string, caseId: string, skillId: string, inputJson?: Record<string, unknown>) =>
      req<{ case: RiskCase; action: AgentAction }>(`/cases/${caseId}/execute-skill?merchant_id=${merchantId}`, {
        method: 'POST',
        body: JSON.stringify({ skill_id: skillId, input_json: inputJson }),
      }),
    markRecovered: (merchantId: string, caseId: string) =>
      req<{ status: string; case_id: string; amount_recovered: number }>(
        `/cases/${caseId}/mark-recovered?merchant_id=${merchantId}`,
        { method: 'POST' },
      ),
    escalate: (merchantId: string, caseId: string) =>
      req<{ status: string }>(`/cases/${caseId}/escalate?merchant_id=${merchantId}`, { method: 'POST' }),
  },
  actions: {
    listForCase: (merchantId: string, caseId: string) =>
      req<AgentAction[]>(`/actions/cases/${caseId}/actions?merchant_id=${merchantId}`),
  },
  audit: {
    list: (merchantId: string, targetId?: string) => {
      const qs = new URLSearchParams({ merchant_id: merchantId })
      if (targetId) qs.set('target_id', targetId)
      return req<AuditEntry[]>(`/audit?${qs.toString()}`)
    },
    verifyChain: (merchantId: string) =>
      req<{ chain_valid: boolean; message: string }>(`/audit/verify-chain?merchant_id=${merchantId}`),
  },
  policies: {
    list: (merchantId: string) =>
      req<Policy[]>(`/policies?merchant_id=${merchantId}`),
    upsert: (merchantId: string, key: string, value: Record<string, unknown>) =>
      req<Policy>(`/policies/${key}?merchant_id=${merchantId}`, {
        method: 'PUT',
        body: JSON.stringify({ value }),
      }),
  },
  metrics: {
    recovery: (merchantId: string, days = 30) =>
      req<RecoveryMetrics>(`/metrics/recovery?merchant_id=${merchantId}&days=${days}`),
  },
  voice: {
    personas: () =>
      req<{ engine: string; personas: VoicePersona[]; tones: Array<{ id: string; label: string }> }>('/voice/personas'),
    startCall: (payload: { merchant_id: string; case_id: string; persona: string; tone: string }) =>
      req<VoiceStartResponse>('/voice/start-call', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    respond: (payload: {
      merchant_id: string
      case_id: string
      call_id: string | null
      utterance: string
      persona: string
      tone: string
      history?: Array<{ role: 'agent' | 'customer'; text: string }>
    }) =>
      req<VoiceRespondResponse>('/voice/respond', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    speak: (payload: { text: string; persona: string; tone: string }) =>
      req<{ audio_url: string | null; fallback_tts: boolean }>('/voice/speak', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
  },
  payments: {
    createOrder: (amount: number, currency = 'INR') =>
      req<CreateOrderResponse>('/payments/create-order', {
        method: 'POST',
        body: JSON.stringify({ amount, currency }),
      }),
    verifyPayment: (payload: VerifyPaymentRequest) =>
      req<VerifyPaymentResponse>('/payments/verify-payment', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
  },
}
