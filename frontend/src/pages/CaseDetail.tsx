import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { format, formatDistanceToNow } from 'date-fns'
import { ArrowLeft, CheckCircle2, Eye, PhoneCall, Play, Sparkles, X } from 'lucide-react'
import {
  api,
  formatINR,
  parseUtcDate,
  resolveAudioUrl,
  type AgentAction,
  type AuditEntry,
  type RiskCase,
  type SkillItem,
} from '../api/client'
import AuditTimeline from '../components/AuditTimeline'
import StatusBadge from '../components/StatusBadge'
import { useMerchant } from '../context/MerchantContext'

interface InstallmentScheduleItem {
  installment_no: number
  due_date: string
  amount_paise: number
  status: string
}

function extractActionDetails(a: AgentAction) {
  const out = (a.output_json ?? {}) as Record<string, unknown>
  const inp = (a.input_json ?? {}) as Record<string, unknown>
  const payload = (typeof out.payload === 'object' && out.payload !== null
    ? out.payload
    : inp) as Record<string, unknown>

  const audioPath = typeof out.audio_url === 'string' ? resolveAudioUrl(out.audio_url) : null
  const shortUrl = typeof out.short_url === 'string' ? out.short_url : null
  const authLink = typeof out.auth_link === 'string' ? out.auth_link : null
  const checkoutUrl = typeof out.checkout_url === 'string' ? out.checkout_url : null
  const ctaUrl = typeof out.cta_url === 'string' ? out.cta_url : null
  const paymentLink = typeof out.payment_link === 'string' ? out.payment_link : null
  const upiUri = typeof out.upi_uri === 'string' ? out.upi_uri : null
  const preferredApp = typeof out.preferred_app === 'string' ? out.preferred_app : null
  const expiresInMins = typeof out.expires_in_minutes === 'number' ? out.expires_in_minutes : null
  const waPreview = typeof out.message_preview === 'string' ? out.message_preview : null
  const waTemplate = typeof out.template_name === 'string' ? out.template_name : null
  const voiceScript = typeof out.script === 'string' ? out.script : null
  const voicePersona = typeof out.persona === 'string' ? out.persona : null
  const voiceTone = typeof out.tone === 'string' ? out.tone : null
  const emailSubject = typeof payload.subject === 'string' ? payload.subject : null
  const emailBody = typeof payload.body_summary === 'string' ? payload.body_summary : null
  const smsMessage = typeof payload.message === 'string' ? payload.message : null
  const recipient = typeof out.recipient === 'string'
    ? out.recipient
    : typeof out.to_phone === 'string'
      ? out.to_phone
      : typeof out.sent_to === 'string'
        ? out.sent_to
        : Array.isArray(out.sent_to)
          ? out.sent_to.filter((item): item is string => typeof item === 'string').join(', ')
          : Array.isArray(out.notified)
            ? out.notified.filter((item): item is string => typeof item === 'string').join(', ')
            : null
  const retryWindow = typeof out.retry_window === 'string' ? out.retry_window : null
  const scheduledFor = typeof out.scheduled_for_utc === 'string' ? out.scheduled_for_utc : null
  const retryJobId = typeof out.job_id === 'string' ? out.job_id : null
  const retryReason = typeof out.reason === 'string' ? out.reason : null
  const graceDays = typeof out.grace_days === 'number' ? out.grace_days : null
  const graceUntil = typeof out.grace_until === 'string' ? out.grace_until : null
  const promisedDate = typeof out.promised_date === 'string' ? out.promised_date : null
  const promisedPaise = typeof out.promised_amount_paise === 'number' ? out.promised_amount_paise : null
  const discountedPaise = typeof out.discounted_amount_paise === 'number' ? out.discounted_amount_paise : null
  const originalPaise = typeof out.original_amount_paise === 'number' ? out.original_amount_paise : null
  const discountPct = typeof out.discount_pct === 'number' ? out.discount_pct : null
  const amountPaise = typeof out.amount_paise === 'number'
    ? out.amount_paise
    : typeof out.total_amount_paise === 'number'
      ? out.total_amount_paise
      : null
  const churnProb = typeof out.churn_probability === 'number' ? out.churn_probability : null
  const riskBand = typeof out.risk_band === 'string' ? out.risk_band : null
  const recommendedNextMove = typeof out.recommended_next_move === 'string' ? out.recommended_next_move : null
  const signalsEvaluated = typeof out.signals_evaluated === 'string' ? out.signals_evaluated : null
  const fromRail = typeof out.from_rail === 'string' ? out.from_rail : null
  const toRail = typeof out.to_rail === 'string' ? out.to_rail : null
  const expectedBoost = typeof out.expected_success_boost === 'string' ? out.expected_success_boost : null
  const planId = typeof out.plan_id === 'string' ? out.plan_id : null
  const planSummary = typeof out.plan_summary === 'string' ? out.plan_summary : null
  const approvalMode = typeof out.approval_mode === 'string' ? out.approval_mode : null
  const installmentsCount = typeof out.installments === 'number' ? out.installments : null
  const perInstallmentPaise = typeof out.per_installment_paise === 'number' ? out.per_installment_paise : null
  const interestRatePct = typeof out.interest_rate_pct === 'number' ? out.interest_rate_pct : null
  const schedule: InstallmentScheduleItem[] = Array.isArray(out.schedule)
    ? out.schedule.filter(
        (item): item is InstallmentScheduleItem =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as InstallmentScheduleItem).installment_no === 'number' &&
          typeof (item as InstallmentScheduleItem).due_date === 'string' &&
          typeof (item as InstallmentScheduleItem).amount_paise === 'number',
      )
    : []

  const primaryLink = shortUrl ?? authLink ?? checkoutUrl ?? ctaUrl ?? paymentLink
  const hasPreview = Boolean(
    primaryLink || upiUri || waPreview || voiceScript || emailSubject || emailBody ||
    smsMessage || retryWindow || graceUntil || promisedDate || audioPath ||
    planSummary || schedule.length > 0 || discountedPaise != null || churnProb != null,
  )

  return {
    out,
    inp,
    audioPath,
    primaryLink,
    upiUri,
    preferredApp,
    expiresInMins,
    waPreview,
    waTemplate,
    voiceScript,
    voicePersona,
    voiceTone,
    emailSubject,
    emailBody,
    smsMessage,
    recipient,
    retryWindow,
    scheduledFor,
    retryJobId,
    retryReason,
    graceDays,
    graceUntil,
    promisedDate,
    promisedPaise,
    discountedPaise,
    originalPaise,
    discountPct,
    amountPaise,
    churnProb,
    riskBand,
    recommendedNextMove,
    signalsEvaluated,
    fromRail,
    toRail,
    expectedBoost,
    planId,
    planSummary,
    approvalMode,
    installmentsCount,
    perInstallmentPaise,
    interestRatePct,
    schedule,
    hasPreview,
  }
}

export default function CaseDetail() {
  const { caseId } = useParams<{ caseId: string }>()
  const navigate = useNavigate()
  const { merchantId, triggerRefresh } = useMerchant()

  const [riskCase, setRiskCase] = useState<RiskCase | null>(null)
  const [actions, setActions] = useState<AgentAction[]>([])
  const [audit, setAudit] = useState<AuditEntry[]>([])
  const [skills, setSkills] = useState<SkillItem[]>([])
  const [selectedSkill, setSelectedSkill] = useState('generate_upi_qr_intent')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)
  const [selectedAction, setSelectedAction] = useState<AgentAction | null>(null)

  const loadDetail = useCallback(() => {
    if (!merchantId || !caseId) return
    setLoading(true)
    Promise.all([
      api.cases.get(merchantId, caseId),
      api.actions.listForCase(merchantId, caseId),
      api.audit.list(merchantId, caseId),
      api.skills.list(merchantId),
    ])
      .then(([c, a, au, sk]) => {
        setRiskCase(c)
        setActions(a)
        setAudit(au)
        setSkills(sk.skills)
      })
      .finally(() => setLoading(false))
  }, [merchantId, caseId])

  useEffect(() => {
    loadDetail()
  }, [loadDetail])

  useEffect(() => {
    if (!selectedAction) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setSelectedAction(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedAction])

  async function handleRunAgent() {
    if (!merchantId || !riskCase) return
    setBusy('agent')
    setNotice(null)
    try {
      const res = await api.cases.runAgent(merchantId, riskCase.id)
      setNotice({
        ok: res.action.status === 'executed',
        text: `Agent ran ${res.action.tool_name.replace(/_/g, ' ')} (${res.action.status}).`,
      })
      triggerRefresh()
      loadDetail()
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(null)
    }
  }

  async function handleExecuteSkill() {
    if (!merchantId || !riskCase || !selectedSkill) return
    setBusy('skill')
    setNotice(null)
    try {
      const res = await api.cases.executeSkill(merchantId, riskCase.id, selectedSkill)
      setNotice({
        ok: res.action.status === 'executed',
        text: `Skill ${selectedSkill.replace(/_/g, ' ')} finished with status: ${res.action.status}.`,
      })
      triggerRefresh()
      loadDetail()
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(null)
    }
  }

  async function handleMarkRecovered() {
    if (!merchantId || !riskCase) return
    setBusy('recover')
    try {
      await api.cases.markRecovered(merchantId, riskCase.id)
      setNotice({ ok: true, text: `Attributed ${formatINR(riskCase.amount_paise)} to the recovery ledger.` })
      triggerRefresh()
      loadDetail()
    } finally {
      setBusy(null)
    }
  }

  async function handleEscalate() {
    if (!merchantId || !riskCase) return
    setBusy('escalate')
    try {
      await api.cases.escalate(merchantId, riskCase.id)
      triggerRefresh()
      loadDetail()
    } finally {
      setBusy(null)
    }
  }

  if (loading) {
    return (
      <div className="page">
        <div className="stock-sheet stock-body section-stack">
          <div className="skeleton" style={{ width: '40%' }} />
          <div className="skeleton" style={{ width: '100%', height: 140 }} />
        </div>
      </div>
    )
  }

  if (!riskCase) {
    return (
      <div className="page">
        <div className="stock-sheet stock-body state-box">
          <p>Case not found.</p>
          <button type="button" className="btn btn--card" onClick={() => navigate('/cases')}>
            Back to cases
          </button>
        </div>
      </div>
    )
  }

  const isTerminal = ['recovered', 'closed_unrecovered'].includes(riskCase.status)

  return (
    <div className="page section-stack">
      <div className="page-header">
        <div>
          <button
            type="button"
            className="btn btn--quiet btn--sm"
            style={{ marginBottom: 'var(--space-sm)' }}
            onClick={() => navigate('/cases')}
          >
            <ArrowLeft size={14} aria-hidden="true" />
            <span>Back to cases</span>
          </button>
          <div className="flex-row">
            <h1 className="page-title">
              {riskCase.customer_name ?? 'Customer'} ({formatINR(riskCase.amount_paise)})
            </h1>
            <StatusBadge status={riskCase.status} />
            {riskCase.status === 'recovered' && <span className="paid-stamp">Recovered</span>}
          </div>
          <p className="page-subtitle">
            {riskCase.source_type.replace(/_/g, ' ')}, created {formatDistanceToNow(parseUtcDate(riskCase.created_at), { addSuffix: true })}
          </p>
        </div>

        <div className="page-actions">
          {!isTerminal && (
            <>
              <button
                type="button"
                className="btn btn--ink"
                disabled={busy !== null}
                aria-busy={busy === 'agent'}
                onClick={handleRunAgent}
              >
                <Sparkles size={15} aria-hidden="true" />
                <span>{busy === 'agent' ? 'Running agent…' : 'Run AI agent'}</span>
              </button>
              <button
                type="button"
                className="btn btn--card"
                onClick={() => navigate(`/voice-agent?caseId=${riskCase.id}`)}
              >
                <PhoneCall size={15} aria-hidden="true" />
                <span>Launch voice call</span>
              </button>
              <button
                type="button"
                className="btn btn--card"
                disabled={busy !== null}
                onClick={handleMarkRecovered}
              >
                <CheckCircle2 size={15} aria-hidden="true" />
                <span>Mark recovered</span>
              </button>
              {riskCase.status !== 'escalated' && (
                <button
                  type="button"
                  className="btn btn--danger"
                  disabled={busy !== null}
                  onClick={handleEscalate}
                >
                  Escalate
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {notice && (
        <div className={`notice-bar ${notice.ok ? 'notice-bar--ok' : 'notice-bar--alert'}`} role="status">
          <span>{notice.text}</span>
        </div>
      )}

      {/* Case & Customer Summary */}
      <div className="grid-2">
        <section className="stock-sheet stock-body">
          <h2 className="stock-title" style={{ marginBottom: 'var(--space-md)' }}>Case record</h2>
          <dl className="kv-list">
            <dt>Case ID</dt>
            <dd className="mono-figure">{riskCase.id}</dd>
            <dt>Amount at risk</dt>
            <dd className="mono-figure">{formatINR(riskCase.amount_paise)}</dd>
            <dt>Source reference</dt>
            <dd className="mono-figure">{riskCase.source_id ?? '—'}</dd>
            <dt>Diagnosis</dt>
            <dd className="mono-figure">{riskCase.diagnosis_code ?? '—'}</dd>
            <dt>Confidence</dt>
            <dd className="mono-figure">
              {riskCase.diagnosis_confidence != null ? `${Math.round(riskCase.diagnosis_confidence * 100)}%` : '—'}
            </dd>
            <dt>Attempts</dt>
            <dd className="mono-figure">{riskCase.attempts_count}</dd>
            <dt>Resolved</dt>
            <dd>{riskCase.resolved_at ? format(parseUtcDate(riskCase.resolved_at), 'PPpp') : '—'}</dd>
          </dl>
        </section>

        <section className="stock-sheet stock-body section-stack">
          <div>
            <h2 className="stock-title" style={{ marginBottom: 'var(--space-md)' }}>Customer & manual skill runner</h2>
            <dl className="kv-list">
              <dt>Name</dt>
              <dd>{riskCase.customer_name ?? '—'}</dd>
              <dt>Email</dt>
              <dd>{riskCase.customer_email ?? '—'}</dd>
              <dt>Phone</dt>
              <dd className="mono-figure">{riskCase.customer_phone ?? '—'}</dd>
            </dl>
          </div>

          {!isTerminal && (
            <div>
              <div className="hairline-rule" />
              <label className="field-label" htmlFor="case-skill-select">
                Execute a specific skill from the 16-skill catalog
              </label>
              <div className="flex-row">
                <select
                  id="case-skill-select"
                  className="select"
                  style={{ flex: '1 1 220px' }}
                  value={selectedSkill}
                  onChange={(e) => setSelectedSkill(e.target.value)}
                >
                  {skills.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.channel})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn--card"
                  disabled={busy !== null}
                  onClick={handleExecuteSkill}
                >
                  <Play size={14} aria-hidden="true" />
                  <span>{busy === 'skill' ? 'Executing…' : 'Execute'}</span>
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Agent Actions */}
      <section className="stock-sheet">
        <div className="stock-header">
          <div>
            <h2 className="stock-title">Agent actions</h2>
            <p className="stock-sub">Click any action to inspect its full brief, schedule, and output</p>
          </div>
          <span className="cell-muted">{actions.length} recorded</span>
        </div>

        {actions.length === 0 ? (
          <div className="state-box">
            <p>No skills have run on this case yet.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Skill</th>
                  <th>Reasoning & output</th>
                  <th>Policy check</th>
                  <th>Status</th>
                  <th>When</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {actions.map((a) => {
                  const d = extractActionDetails(a)

                  return (
                    <tr
                      key={a.id}
                      className="is-clickable"
                      onClick={() => setSelectedAction(a)}
                    >
                      <td style={{ fontWeight: 500 }}>{a.tool_name.replace(/_/g, ' ')}</td>
                      <td style={{ maxWidth: 440 }}>
                        <div>{a.reasoning_summary ?? '—'}</div>
                        {d.hasPreview && (
                          <div className="action-preview">
                            {d.recipient && <div className="action-preview-line"><strong>To:</strong> {d.recipient}</div>}
                            {d.emailSubject && <div className="action-preview-line"><strong>Subject:</strong> {d.emailSubject}</div>}
                            {d.emailBody && <div className="action-preview-line">{d.emailBody}</div>}
                            {d.smsMessage && <div className="action-preview-line"><strong>SMS:</strong> {d.smsMessage}</div>}
                            {d.waPreview && <div className="action-preview-line"><strong>WhatsApp:</strong> {d.waPreview}</div>}
                            {d.voiceScript && <div className="action-preview-line"><strong>Spoken script:</strong> {d.voiceScript}</div>}
                            {d.planSummary && (
                              <div className="action-preview-line">
                                <strong>Installment plan:</strong> {d.planSummary}
                                {d.installmentsCount != null && d.perInstallmentPaise != null
                                  ? ` (${d.installmentsCount} payments of ${formatINR(d.perInstallmentPaise)})`
                                  : ''}
                              </div>
                            )}
                            {d.retryWindow && (
                              <div className="action-preview-line">
                                <strong>Retry window:</strong> {d.retryWindow}
                                {d.scheduledFor ? ` (${format(parseUtcDate(d.scheduledFor), 'PPp')})` : ''}
                              </div>
                            )}
                            {d.graceUntil && <div className="action-preview-line"><strong>Grace active until:</strong> {d.graceUntil}</div>}
                            {d.promisedDate && <div className="action-preview-line"><strong>Promised date:</strong> {d.promisedDate}</div>}
                            {d.discountedPaise != null && (
                              <div className="action-preview-line"><strong>Discounted offer:</strong> {formatINR(d.discountedPaise)}</div>
                            )}
                            {d.churnProb != null && (
                              <div className="action-preview-line">
                                <strong>Churn score:</strong> {Math.round(d.churnProb * 100)}% ({d.riskBand ?? 'scored'})
                              </div>
                            )}
                            {d.primaryLink && (
                              <div className="mono-figure action-preview-line">
                                Link: {d.primaryLink}
                              </div>
                            )}
                            {d.upiUri && <div className="mono-figure action-preview-line">{d.upiUri}</div>}
                            {d.audioPath && (
                              <audio
                                controls
                                src={d.audioPath}
                                onClick={(e) => e.stopPropagation()}
                                style={{ marginTop: 'var(--space-2xs)', height: 32, maxWidth: '100%' }}
                              />
                            )}
                            {a.tool_name === 'place_voice_recovery_call' && (
                              <div>
                                <button
                                  type="button"
                                  className="btn btn--quiet btn--sm"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    navigate(`/voice-agent?caseId=${riskCase.id}`)
                                  }}
                                >
                                  <PhoneCall size={12} aria-hidden="true" />
                                  <span>Open live voice studio</span>
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td>
                        <StatusBadge status={a.policy_check_result ?? 'pending'} />
                        {a.policy_check_reason && (
                          <div className="cell-muted" style={{ marginTop: 'var(--space-2xs)' }}>
                            {a.policy_check_reason}
                          </div>
                        )}
                      </td>
                      <td><StatusBadge status={a.status} /></td>
                      <td className="cell-muted">
                        {formatDistanceToNow(parseUtcDate(a.created_at), { addSuffix: true })}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn--quiet btn--sm"
                          onClick={(e) => {
                            e.stopPropagation()
                            setSelectedAction(a)
                          }}
                          aria-label={`Inspect ${a.tool_name.replace(/_/g, ' ')}`}
                        >
                          <Eye size={13} aria-hidden="true" />
                          <span>Brief</span>
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Audit Trail */}
      <section className="stock-sheet stock-body">
        <div className="flex-between" style={{ marginBottom: 'var(--space-md)' }}>
          <h2 className="stock-title">Case audit trail</h2>
          <span className="cell-muted">{audit.length} entries</span>
        </div>
        <AuditTimeline entries={audit} />
      </section>

      {selectedAction && (() => {
        const d = extractActionDetails(selectedAction)
        return (
          <div
            className="modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="action-brief-title"
            onClick={(e) => {
              if (e.target === e.currentTarget) setSelectedAction(null)
            }}
          >
            <div className="stock-sheet modal-sheet modal-sheet--wide">
              <div className="stock-header">
                <div>
                  <div className="flex-row">
                    <h2 id="action-brief-title" className="stock-title">
                      {selectedAction.tool_name.replace(/_/g, ' ')}
                    </h2>
                    <StatusBadge status={selectedAction.status} />
                  </div>
                  <p className="stock-sub">
                    Recorded {format(parseUtcDate(selectedAction.created_at), 'PPpp')} ({formatDistanceToNow(parseUtcDate(selectedAction.created_at), { addSuffix: true })})
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn--quiet btn--sm"
                  onClick={() => setSelectedAction(null)}
                  aria-label="Close action brief"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>

              <div className="stock-body section-stack">
                <dl className="kv-list">
                  <dt>Action ID</dt>
                  <dd className="mono-figure">{selectedAction.id}</dd>
                  <dt>Skill identifier</dt>
                  <dd className="mono-figure">{selectedAction.tool_name}</dd>
                  <dt>Policy engine</dt>
                  <dd>
                    <div className="flex-row">
                      <StatusBadge status={selectedAction.policy_check_result ?? 'pending'} />
                      <span className="cell-muted">{selectedAction.policy_check_reason ?? 'No notes'}</span>
                    </div>
                  </dd>
                  {d.recipient && (
                    <>
                      <dt>Recipient</dt>
                      <dd className="mono-figure">{d.recipient}</dd>
                    </>
                  )}
                </dl>

                {selectedAction.reasoning_summary && (
                  <div className="action-preview">
                    <div className="action-preview-line">
                      <strong>Agent reasoning:</strong> {selectedAction.reasoning_summary}
                    </div>
                  </div>
                )}

                {d.hasPreview && (
                  <div className="action-preview">
                    {d.emailSubject && <div className="action-preview-line"><strong>Email subject:</strong> {d.emailSubject}</div>}
                    {d.emailBody && <div className="action-preview-line"><strong>Email body:</strong> {d.emailBody}</div>}
                    {d.smsMessage && <div className="action-preview-line"><strong>SMS copy:</strong> {d.smsMessage}</div>}
                    {d.waTemplate && <div className="action-preview-line"><strong>WhatsApp template:</strong> {d.waTemplate}</div>}
                    {d.waPreview && <div className="action-preview-line"><strong>WhatsApp message:</strong> {d.waPreview}</div>}
                    {d.voicePersona && (
                      <div className="action-preview-line">
                        <strong>Voice persona:</strong> {d.voicePersona}{d.voiceTone ? ` (${d.voiceTone})` : ''}
                      </div>
                    )}
                    {d.voiceScript && <div className="action-preview-line"><strong>Spoken script:</strong> {d.voiceScript}</div>}
                    {d.fromRail && d.toRail && (
                      <div className="action-preview-line">
                        <strong>Rail switch:</strong> {d.fromRail} to {d.toRail}{d.expectedBoost ? ` (estimated lift ${d.expectedBoost})` : ''}
                      </div>
                    )}
                    {d.retryWindow && (
                      <div className="action-preview-line">
                        <strong>Retry window:</strong> {d.retryWindow}
                        {d.scheduledFor ? ` (${format(parseUtcDate(d.scheduledFor), 'PPpp')})` : ''}
                      </div>
                    )}
                    {d.retryJobId && <div className="mono-figure action-preview-line">Job ID: {d.retryJobId}</div>}
                    {d.retryReason && <div className="action-preview-line"><strong>Schedule rationale:</strong> {d.retryReason}</div>}
                    {d.graceDays != null && <div className="action-preview-line"><strong>Grace window:</strong> {d.graceDays} days</div>}
                    {d.graceUntil && <div className="action-preview-line"><strong>Grace active until:</strong> {d.graceUntil}</div>}
                    {d.promisedDate && <div className="action-preview-line"><strong>Promised payment date:</strong> {d.promisedDate}</div>}
                    {d.promisedPaise != null && (
                      <div className="action-preview-line"><strong>Promised amount:</strong> {formatINR(d.promisedPaise)}</div>
                    )}
                    {d.originalPaise != null && (
                      <div className="action-preview-line"><strong>Original amount:</strong> {formatINR(d.originalPaise)}</div>
                    )}
                    {d.discountedPaise != null && (
                      <div className="action-preview-line">
                        <strong>Discounted offer:</strong> {formatINR(d.discountedPaise)}
                        {d.discountPct != null ? ` (${d.discountPct}% off)` : ''}
                      </div>
                    )}
                    {d.amountPaise != null && d.discountedPaise == null && (
                      <div className="action-preview-line"><strong>Total amount:</strong> {formatINR(d.amountPaise)}</div>
                    )}
                    {d.churnProb != null && (
                      <div className="action-preview-line">
                        <strong>Churn risk:</strong> {Math.round(d.churnProb * 100)}% ({d.riskBand ?? 'scored'})
                        {d.recommendedNextMove ? `, next recommended move: ${d.recommendedNextMove.replace(/_/g, ' ')}` : ''}
                      </div>
                    )}
                    {d.signalsEvaluated && (
                      <div className="action-preview-line"><strong>Signals evaluated:</strong> {d.signalsEvaluated}</div>
                    )}
                    {d.planId && <div className="mono-figure action-preview-line">Plan ID: {d.planId}</div>}
                    {d.approvalMode && (
                      <div className="action-preview-line">
                        <strong>Approval mode:</strong> {d.approvalMode.replace(/_/g, ' ')}
                      </div>
                    )}
                    {d.interestRatePct != null && (
                      <div className="action-preview-line"><strong>Interest rate:</strong> {d.interestRatePct}%</div>
                    )}
                    {d.planSummary && <div className="action-preview-line"><strong>Plan summary:</strong> {d.planSummary}</div>}
                    {d.primaryLink && <div className="mono-figure action-preview-line">Link: {d.primaryLink}</div>}
                    {d.upiUri && <div className="mono-figure action-preview-line">UPI intent: {d.upiUri}</div>}
                    {d.preferredApp && (
                      <div className="action-preview-line">
                        <strong>Preferred app:</strong> {d.preferredApp}
                        {d.expiresInMins != null ? ` (expires in ${d.expiresInMins} minutes)` : ''}
                      </div>
                    )}
                    {d.audioPath && (
                      <audio
                        controls
                        src={d.audioPath}
                        style={{ marginTop: 'var(--space-2xs)', height: 34, width: '100%' }}
                      />
                    )}
                  </div>
                )}

                {d.schedule.length > 0 && (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Installment</th>
                          <th>Due date</th>
                          <th>Amount</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.schedule.map((item) => (
                          <tr key={item.installment_no}>
                            <td className="mono-figure">#{item.installment_no}</td>
                            <td className="mono-figure">{item.due_date}</td>
                            <td className="mono-figure">{formatINR(item.amount_paise)}</td>
                            <td><StatusBadge status={item.status} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <details className="raw-json-details">
                  <summary className="raw-json-summary">Inspect raw input and output JSON</summary>
                  <pre className="json-pre">
                    {JSON.stringify(
                      {
                        input_json: selectedAction.input_json ?? {},
                        output_json: selectedAction.output_json ?? {},
                      },
                      null,
                      2,
                    )}
                  </pre>
                </details>
              </div>
            </div>
          </div>
        )
      })()}
    </div>
  )
}
