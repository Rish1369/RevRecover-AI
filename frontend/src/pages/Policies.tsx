import { useCallback, useEffect, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { api, type Policy } from '../api/client'
import { useMerchant } from '../context/MerchantContext'

const POLICY_META: Record<string, { label: string; desc: string; type: 'number' | 'boolean' | 'json' }> = {
  max_actions_per_case: {
    label: 'Max actions per case',
    desc: 'Maximum automated interventions before escalation',
    type: 'number',
  },
  cooldown_hours: {
    label: 'Cooldown hours',
    desc: 'Minimum hours between touches on the same customer (0 for live demo)',
    type: 'number',
  },
  contact_hours_start: {
    label: 'Contact window start (IST)',
    desc: '24h IST hour before which voice, SMS, WhatsApp, and email pause',
    type: 'number',
  },
  contact_hours_end: {
    label: 'Contact window end (IST)',
    desc: '24h IST hour after which outreach pauses',
    type: 'number',
  },
  max_discount_pct: {
    label: 'Max discount %',
    desc: 'Maximum courtesy discount the agent can offer',
    type: 'number',
  },
  max_agent_spend_per_day: {
    label: 'Daily spend ceiling (USD)',
    desc: 'Max LLM cost before pausing automation',
    type: 'number',
  },
  dnc_respect: {
    label: 'Respect DNC list',
    desc: 'Always skip do-not-contact customers',
    type: 'boolean',
  },
  diagnosis_playbook: {
    label: 'Diagnosis playbook',
    desc: 'Maps diagnosis codes to allowed skill IDs',
    type: 'json',
  },
}

export default function Policies() {
  const { merchantId } = useMerchant()
  const [policies, setPolicies] = useState<Policy[]>([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const loadPolicies = useCallback(() => {
    if (!merchantId) return
    setLoading(true)
    api.policies
      .list(merchantId)
      .then(setPolicies)
      .finally(() => setLoading(false))
  }, [merchantId])

  useEffect(() => {
    loadPolicies()
  }, [loadPolicies])

  function getValue(policy: Policy): string {
    const meta = POLICY_META[policy.key]
    const raw = policy.value
    if (meta?.type === 'json') return JSON.stringify(raw, null, 2)
    if (typeof raw === 'object' && raw !== null && 'v' in raw) return String(raw.v)
    return JSON.stringify(raw)
  }

  async function handleSave(key: string) {
    if (!merchantId) return
    const raw = editing[key]
    if (raw == null) return
    setSaving(key)
    setNotice(null)
    try {
      const meta = POLICY_META[key]
      let value: Record<string, unknown>
      if (meta?.type === 'json') {
        value = JSON.parse(raw)
      } else if (meta?.type === 'boolean') {
        value = { v: raw.trim().toLowerCase() === 'true' }
      } else {
        value = { v: Number(raw) }
      }
      const updated = await api.policies.upsert(merchantId, key, value)
      setPolicies((prev) => prev.map((p) => (p.key === key ? updated : p)))
      setEditing((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
      setNotice(`Saved policy "${POLICY_META[key]?.label ?? key}".`)
    } finally {
      setSaving(null)
    }
  }

  async function applyPreset(mode: 'demo' | 'strict') {
    if (!merchantId) return
    setSaving('preset')
    setNotice(null)
    try {
      const updates =
        mode === 'demo'
          ? { cooldown_hours: 0, contact_hours_start: 0, contact_hours_end: 24 }
          : { cooldown_hours: 4, contact_hours_start: 9, contact_hours_end: 21 }

      for (const [key, val] of Object.entries(updates)) {
        await api.policies.upsert(merchantId, key, { v: val })
      }
      setNotice(
        mode === 'demo'
          ? 'Applied 24x7 demo guardrails (0h cooldown, open contact window).'
          : 'Applied strict production guardrails (4h cooldown, 09:00–21:00 IST).',
      )
      loadPolicies()
    } finally {
      setSaving(null)
    }
  }

  return (
    <div className="page section-stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Policies</h1>
          <p className="page-subtitle">
            Hard guardrails enforced deterministically before any agent skill executes
          </p>
        </div>

        <div className="page-actions">
          <button
            type="button"
            className="btn btn--card btn--sm"
            disabled={saving !== null}
            onClick={() => applyPreset('demo')}
          >
            <ShieldCheck size={14} aria-hidden="true" />
            <span>Demo 24x7 preset</span>
          </button>
          <button
            type="button"
            className="btn btn--quiet btn--sm"
            disabled={saving !== null}
            onClick={() => applyPreset('strict')}
          >
            Strict IST hours preset
          </button>
        </div>
      </div>

      {notice && (
        <div className="notice-bar notice-bar--ok" role="status">
          <span>{notice}</span>
        </div>
      )}

      <section className="stock-sheet stock-body">
        {loading ? (
          <div className="section-stack">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="skeleton" style={{ width: '100%' }} />
            ))}
          </div>
        ) : (
          policies.map((policy) => {
            const meta = POLICY_META[policy.key]
            const isEditing = policy.key in editing
            const isJson = meta?.type === 'json'

            return (
              <div key={policy.key} className="policy-row">
                <div>
                  <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>
                    {meta?.label ?? policy.key}
                  </div>
                  <div className="cell-muted" style={{ marginTop: 'var(--space-3xs)' }}>
                    {meta?.desc ?? ''}
                  </div>
                </div>

                <div>
                  {isEditing ? (
                    isJson ? (
                      <textarea
                        className="textarea"
                        rows={8}
                        aria-label={meta?.label ?? policy.key}
                        value={editing[policy.key]}
                        onChange={(e) => setEditing((p) => ({ ...p, [policy.key]: e.target.value }))}
                      />
                    ) : (
                      <input
                        className="input"
                        aria-label={meta?.label ?? policy.key}
                        value={editing[policy.key]}
                        onChange={(e) => setEditing((p) => ({ ...p, [policy.key]: e.target.value }))}
                      />
                    )
                  ) : (
                    <div
                      className={isJson ? 'mono-figure' : ''}
                      style={{
                        padding: 'var(--space-xs) var(--space-sm)',
                        backgroundColor: 'var(--color-paper)',
                        border: '1px solid var(--color-rule)',
                        borderRadius: 'var(--radius-input)',
                        maxHeight: isJson ? 132 : undefined,
                        overflow: 'auto',
                        whiteSpace: isJson ? 'pre' : 'normal',
                      }}
                    >
                      {getValue(policy)}
                    </div>
                  )}
                </div>

                <div className="flex-row">
                  {isEditing ? (
                    <>
                      <button
                        type="button"
                        className="btn btn--ink btn--sm"
                        disabled={saving === policy.key}
                        onClick={() => handleSave(policy.key)}
                      >
                        {saving === policy.key ? 'Saving…' : 'Save'}
                      </button>
                      <button
                        type="button"
                        className="btn btn--quiet btn--sm"
                        onClick={() =>
                          setEditing((p) => {
                            const next = { ...p }
                            delete next[policy.key]
                            return next
                          })
                        }
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--card btn--sm"
                      onClick={() => setEditing((p) => ({ ...p, [policy.key]: getValue(policy) }))}
                    >
                      Edit
                    </button>
                  )}
                </div>
              </div>
            )
          })
        )}
      </section>
    </div>
  )
}
