import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { format, formatDistanceToNow } from 'date-fns'
import { ArrowLeft, CheckCircle2, PhoneCall, Play, Sparkles } from 'lucide-react'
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
            <p className="stock-sub">Every proposed skill passes the merchant policy engine before execution</p>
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
                </tr>
              </thead>
              <tbody>
                {actions.map((a) => {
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
                  const upiUri = typeof out.upi_uri === 'string' ? out.upi_uri : null
                  const waPreview = typeof out.message_preview === 'string' ? out.message_preview : null
                  const voiceScript = typeof out.script === 'string' ? out.script : null
                  const emailSubject = typeof payload.subject === 'string' ? payload.subject : null
                  const emailBody = typeof payload.body_summary === 'string' ? payload.body_summary : null
                  const smsMessage = typeof payload.message === 'string' ? payload.message : null
                  const recipient = typeof out.recipient === 'string'
                    ? out.recipient
                    : typeof out.to_phone === 'string'
                      ? out.to_phone
                      : typeof out.sent_to === 'string'
                        ? out.sent_to
                        : null
                  const retryWindow = typeof out.retry_window === 'string' ? out.retry_window : null
                  const scheduledFor = typeof out.scheduled_for_utc === 'string' ? out.scheduled_for_utc : null
                  const graceUntil = typeof out.grace_until === 'string' ? out.grace_until : null
                  const promisedDate = typeof out.promised_date === 'string' ? out.promised_date : null
                  const discountedPaise = typeof out.discounted_amount_paise === 'number' ? out.discounted_amount_paise : null

                  const hasPreview = Boolean(
                    shortUrl || authLink || checkoutUrl || ctaUrl || upiUri || waPreview ||
                    voiceScript || emailSubject || emailBody || smsMessage || retryWindow ||
                    graceUntil || promisedDate || audioPath,
                  )

                  return (
                    <tr key={a.id}>
                      <td style={{ fontWeight: 500 }}>{a.tool_name.replace(/_/g, ' ')}</td>
                      <td style={{ maxWidth: 440 }}>
                        <div>{a.reasoning_summary ?? '—'}</div>
                        {hasPreview && (
                          <div className="action-preview">
                            {recipient && <div className="action-preview-line"><strong>To:</strong> {recipient}</div>}
                            {emailSubject && <div className="action-preview-line"><strong>Subject:</strong> {emailSubject}</div>}
                            {emailBody && <div className="action-preview-line">{emailBody}</div>}
                            {smsMessage && <div className="action-preview-line"><strong>SMS:</strong> {smsMessage}</div>}
                            {waPreview && <div className="action-preview-line"><strong>WhatsApp:</strong> {waPreview}</div>}
                            {voiceScript && <div className="action-preview-line"><strong>Spoken script:</strong> {voiceScript}</div>}
                            {retryWindow && (
                              <div className="action-preview-line">
                                <strong>Retry window:</strong> {retryWindow}
                                {scheduledFor ? ` (${format(parseUtcDate(scheduledFor), 'PPp')})` : ''}
                              </div>
                            )}
                            {graceUntil && <div className="action-preview-line"><strong>Grace active until:</strong> {graceUntil}</div>}
                            {promisedDate && <div className="action-preview-line"><strong>Promised date:</strong> {promisedDate}</div>}
                            {discountedPaise != null && (
                              <div className="action-preview-line"><strong>Discounted offer:</strong> {formatINR(discountedPaise)}</div>
                            )}
                            {(shortUrl || authLink || checkoutUrl || ctaUrl) && (
                              <div className="mono-figure action-preview-line">
                                Link: {shortUrl ?? authLink ?? checkoutUrl ?? ctaUrl}
                              </div>
                            )}
                            {upiUri && <div className="mono-figure action-preview-line">{upiUri}</div>}
                            {audioPath && (
                              <audio
                                controls
                                src={audioPath}
                                style={{ marginTop: 'var(--space-2xs)', height: 32, maxWidth: '100%' }}
                              />
                            )}
                            {a.tool_name === 'place_voice_recovery_call' && (
                              <div>
                                <button
                                  type="button"
                                  className="btn btn--quiet btn--sm"
                                  onClick={() => navigate(`/voice-agent?caseId=${riskCase.id}`)}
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
    </div>
  )
}
