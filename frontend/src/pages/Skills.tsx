import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Play } from 'lucide-react'
import { api, formatINR, type RiskCase, type SkillItem } from '../api/client'
import { useMerchant } from '../context/MerchantContext'

const CATEGORIES = ['All', 'Payment', 'Voice', 'Outreach', 'Billing', 'Retention', 'Intelligence', 'Governance']

export default function Skills() {
  const { merchantId, triggerRefresh } = useMerchant()
  const navigate = useNavigate()

  const [skills, setSkills] = useState<SkillItem[]>([])
  const [cases, setCases] = useState<RiskCase[]>([])
  const [targetCaseId, setTargetCaseId] = useState('')
  const [category, setCategory] = useState('All')
  const [loading, setLoading] = useState(true)
  const [runningSkill, setRunningSkill] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ ok: boolean; text: string; caseId?: string } | null>(null)

  const loadSkills = useCallback(() => {
    if (!merchantId) return
    setLoading(true)
    Promise.all([api.skills.list(merchantId), api.cases.list(merchantId)])
      .then(([sk, list]) => {
        setSkills(sk.skills)
        const open = list.filter((c) => !['recovered', 'closed_unrecovered'].includes(c.status))
        const pool = open.length > 0 ? open : list
        setCases(pool)
        if (!targetCaseId && pool.length > 0) {
          setTargetCaseId(pool[0].id)
        }
      })
      .finally(() => setLoading(false))
  }, [merchantId, targetCaseId])

  useEffect(() => {
    loadSkills()
  }, [loadSkills])

  async function handleRunSkill(skillId: string) {
    if (!merchantId || !targetCaseId) return
    setRunningSkill(skillId)
    setNotice(null)
    try {
      const res = await api.cases.executeSkill(merchantId, targetCaseId, skillId)
      setNotice({
        ok: res.action.status === 'executed',
        text: `${skillId.replace(/_/g, ' ')} finished with status: ${res.action.status}.`,
        caseId: targetCaseId,
      })
      triggerRefresh()
      loadSkills()
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) })
    } finally {
      setRunningSkill(null)
    }
  }

  const visible = category === 'All' ? skills : skills.filter((s) => s.category === category)

  return (
    <div className="page section-stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Agent skills ({skills.length})</h1>
          <p className="page-subtitle">
            Policy-governed payment, voice, messaging, and retention actions available to the agent
          </p>
        </div>

        <div className="page-actions">
          <div style={{ minWidth: 260 }}>
            <label className="visually-hidden" htmlFor="skill-test-case">Target case for skill test</label>
            <select
              id="skill-test-case"
              className="select"
              value={targetCaseId}
              onChange={(e) => setTargetCaseId(e.target.value)}
            >
              {cases.map((c) => (
                <option key={c.id} value={c.id}>
                  Test on: {c.customer_name ?? 'Customer'} ({formatINR(c.amount_paise)})
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div className="groove" role="group" aria-label="Filter skills by category">
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            className={`groove-btn${category === cat ? ' is-active' : ''}`}
            onClick={() => setCategory(cat)}
          >
            {cat}
          </button>
        ))}
      </div>

      {notice && (
        <div className={`notice-bar ${notice.ok ? 'notice-bar--ok' : 'notice-bar--alert'}`} role="status">
          <span>{notice.text}</span>
          {notice.caseId && (
            <button
              type="button"
              className="btn btn--quiet btn--sm"
              onClick={() => navigate(`/cases/${notice.caseId}`)}
            >
              Inspect case
            </button>
          )}
        </div>
      )}

      {loading ? (
        <div className="stock-sheet stock-body section-stack">
          {[1, 2, 3].map((i) => (
            <div key={i} className="skeleton" style={{ width: '100%' }} />
          ))}
        </div>
      ) : (
        <section className="stock-sheet">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Skill</th>
                  <th>Channel</th>
                  <th>Guardrails</th>
                  <th>Est. lift</th>
                  <th>Runs</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((skill) => (
                  <tr key={skill.id}>
                    <td style={{ maxWidth: 380 }}>
                      <div style={{ fontWeight: 600 }}>{skill.name}</div>
                      <div className="cell-muted" style={{ marginTop: 'var(--space-3xs)' }}>
                        {skill.description}
                      </div>
                      <div className="mono-figure cell-muted" style={{ marginTop: 'var(--space-2xs)' }}>
                        {skill.id}
                      </div>
                    </td>
                    <td>
                      <span className="badge">{skill.channel}</span>
                    </td>
                    <td>
                      <div className="flex-row">
                        {skill.contact_hours_gated && <span className="badge badge-monitoring">Contact hours</span>}
                        {skill.requires_approval && <span className="badge badge-escalated">Human approval</span>}
                        {!skill.contact_hours_gated && !skill.requires_approval && (
                          <span className="badge badge-recovered">Auto-ready</span>
                        )}
                      </div>
                    </td>
                    <td className="mono-figure">+{skill.estimated_lift_pct}%</td>
                    <td className="mono-figure">{skill.executions}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn--card btn--sm"
                        disabled={!targetCaseId || runningSkill === skill.id}
                        aria-busy={runningSkill === skill.id}
                        onClick={() => handleRunSkill(skill.id)}
                      >
                        <Play size={13} aria-hidden="true" />
                        <span>{runningSkill === skill.id ? 'Running…' : 'Test skill'}</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  )
}
