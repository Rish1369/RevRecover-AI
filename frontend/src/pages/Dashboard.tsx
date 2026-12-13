import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { PhoneCall, Play, RefreshCw } from 'lucide-react'
import { api, formatINR, type RecoveryMetrics, type RiskCase } from '../api/client'
import StatusBadge from '../components/StatusBadge'
import { useMerchant } from '../context/MerchantContext'

const CHART_SERIES = [
  'var(--color-chart-1)',
  'var(--color-chart-2)',
  'var(--color-chart-3)',
  'var(--color-chart-4)',
  'var(--color-chart-5)',
]

export default function Dashboard() {
  const { merchantId, loading: merchantLoading, error: merchantError, reloadMerchant, refreshTrigger, triggerRefresh, openSimulateModal } = useMerchant()
  const navigate = useNavigate()

  const [metrics, setMetrics] = useState<RecoveryMetrics | null>(null)
  const [activeCases, setActiveCases] = useState<RiskCase[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [days, setDays] = useState(30)
  const [runningCaseId, setRunningCaseId] = useState<string | null>(null)

  const loadData = useCallback(() => {
    if (!merchantId) return
    setLoading(true)
    setError(null)
    Promise.all([
      api.metrics.recovery(merchantId, days),
      api.cases.list(merchantId),
    ])
      .then(([m, list]) => {
        setMetrics(m)
        setActiveCases(
          list.filter((c) => !['recovered', 'closed_unrecovered'].includes(c.status)).slice(0, 6),
        )
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoading(false))
  }, [merchantId, days])

  useEffect(() => {
    loadData()
  }, [loadData, refreshTrigger])

  async function handleQuickRun(caseId: string) {
    if (!merchantId) return
    setRunningCaseId(caseId)
    try {
      await api.cases.runAgent(merchantId, caseId)
      triggerRefresh()
    } finally {
      setRunningCaseId(null)
    }
  }

  if (merchantLoading) {
    return (
      <div className="page">
        <div className="stock-sheet stock-body section-stack">
          <div className="skeleton" style={{ width: '35%' }} />
          <div className="skeleton" style={{ width: '65%' }} />
        </div>
      </div>
    )
  }

  if (merchantError || !merchantId) {
    return (
      <div className="page">
        <div className="stock-sheet stock-body state-box">
          <h2>Backend connection unavailable</h2>
          <p>{merchantError || 'Could not reach the RevRecover API on port 8000.'}</p>
          <button type="button" className="btn btn--ink" onClick={reloadMerchant}>
            <RefreshCw size={15} aria-hidden="true" />
            <span>Retry connection</span>
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Recovery ledger</h1>
          <p className="page-subtitle">
            Automated revenue attribution, live recovery queue, and agent skill telemetry
          </p>
        </div>

        <div className="page-actions">
          <div className="groove" role="group" aria-label="Lookback period">
            {[7, 30, 90].map((d) => (
              <button
                key={d}
                type="button"
                className={`groove-btn${days === d ? ' is-active' : ''}`}
                onClick={() => setDays(d)}
              >
                {d} days
              </button>
            ))}
          </div>
          <button type="button" className="btn btn--ink" onClick={openSimulateModal}>
            Simulate failed payment
          </button>
        </div>
      </div>

      {error && (
        <div className="notice-bar notice-bar--alert" style={{ marginBottom: 'var(--space-lg)' }} role="alert">
          <span>{error}</span>
          <button type="button" className="btn btn--quiet btn--sm" onClick={loadData}>
            Retry
          </button>
        </div>
      )}

      {loading && !metrics && (
        <div className="section-stack">
          <div className="board-band">
            <div className="kpi-grid">
              {[1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="kpi-cell">
                  <div className="skeleton" style={{ width: '60%', opacity: 0.25 }} />
                </div>
              ))}
            </div>
          </div>
          <div className="stock-sheet stock-body">
            <div className="skeleton" style={{ width: '100%', height: 180 }} />
          </div>
        </div>
      )}

      {metrics && (
        <div className="section-stack">
          {/* Espresso-ink Board KPI Band */}
          <section className="board-band" aria-label="Recovery summary">
            <div className="kpi-grid">
              <div className="kpi-cell">
                <div className="kpi-label">Revenue recovered</div>
                <div className="kpi-value kpi-value--accent">{formatINR(metrics.total_recovered_paise)}</div>
                <div className="kpi-meta">{metrics.recovered_cases} cases settled</div>
              </div>
              <div className="kpi-cell">
                <div className="kpi-label">Recovery rate</div>
                <div className="kpi-value">{metrics.recovery_rate_pct}%</div>
                <div className="kpi-meta">{metrics.total_cases} total cases</div>
              </div>
              <div className="kpi-cell">
                <div className="kpi-label">Open at-risk balance</div>
                <div className="kpi-value">{formatINR(metrics.total_at_risk_paise)}</div>
                <div className="kpi-meta">{metrics.monitoring_cases} in monitoring</div>
              </div>
              <div className="kpi-cell">
                <div className="kpi-label">Avg recovery time</div>
                <div className="kpi-value">
                  {metrics.avg_recovery_days != null ? `${metrics.avg_recovery_days}d` : '—'}
                </div>
                <div className="kpi-meta">7-day attribution window</div>
              </div>
              <div className="kpi-cell">
                <div className="kpi-label">Human escalations</div>
                <div className="kpi-value">{metrics.escalated_cases}</div>
                <div className="kpi-meta">Awaiting specialist review</div>
              </div>
            </div>
          </section>

          {/* Signature Live Recovery Queue */}
          <section className="stock-sheet">
            <div className="stock-header">
              <div>
                <h2 className="stock-title">Live recovery queue</h2>
                <p className="stock-sub">Active cases ready for autonomous action or neural voice outreach</p>
              </div>
              <button
                type="button"
                className="btn btn--card btn--sm"
                onClick={() => navigate('/cases')}
              >
                View all cases
              </button>
            </div>

            {activeCases.length === 0 ? (
              <div className="state-box">
                <p>No active open cases right now.</p>
                <button type="button" className="btn btn--card" onClick={openSimulateModal}>
                  Simulate failure
                </button>
              </div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Customer</th>
                      <th>Amount</th>
                      <th>Diagnosis</th>
                      <th>Status</th>
                      <th>Attempts</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeCases.map((c) => (
                      <tr
                        key={c.id}
                        className="is-clickable"
                        onClick={() => navigate(`/cases/${c.id}`)}
                      >
                        <td>
                          <div style={{ fontWeight: 500 }}>{c.customer_name ?? 'Customer'}</div>
                          <div className="cell-muted">{c.customer_email ?? c.source_id}</div>
                        </td>
                        <td className="mono-figure">{formatINR(c.amount_paise)}</td>
                        <td>
                          <span className="mono-figure">{c.diagnosis_code ?? 'pending'}</span>
                        </td>
                        <td><StatusBadge status={c.status} /></td>
                        <td className="mono-figure">{c.attempts_count}</td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <div className="flex-row">
                            <button
                              type="button"
                              className="btn btn--card btn--sm"
                              disabled={runningCaseId === c.id}
                              aria-busy={runningCaseId === c.id}
                              onClick={() => handleQuickRun(c.id)}
                            >
                              <Play size={13} aria-hidden="true" />
                              <span>{runningCaseId === c.id ? 'Running…' : 'Run agent'}</span>
                            </button>
                            <button
                              type="button"
                              className="btn btn--quiet btn--sm"
                              onClick={() => navigate(`/voice-agent?caseId=${c.id}`)}
                            >
                              <PhoneCall size={13} aria-hidden="true" />
                              <span>Call</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Charts */}
          <div className="grid-2">
            <section className="stock-sheet">
              <div className="stock-header">
                <div>
                  <h2 className="stock-title">Recovery by diagnosis</h2>
                  <p className="stock-sub">Recovered cases compared against total volume</p>
                </div>
              </div>
              <div className="stock-body">
                {metrics.by_diagnosis.length === 0 ? (
                  <div className="state-box"><p>No diagnosis data in this window.</p></div>
                ) : (
                  <div className="chart-box">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={metrics.by_diagnosis} layout="vertical" margin={{ left: 8, right: 12 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--color-rule)" horizontal={false} />
                        <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--color-muted)' }} tickLine={false} axisLine={false} />
                        <YAxis
                          type="category"
                          dataKey="diagnosis_code"
                          width={150}
                          tickFormatter={(val: string) => val.replace(/_/g, ' ')}
                          tick={{ fontSize: 11, fill: 'var(--color-ink-2)' }}
                          tickLine={false}
                          axisLine={false}
                        />
                        <Tooltip
                          contentStyle={{
                            background: 'var(--color-cotton)',
                            border: '1px solid var(--color-rule-2)',
                            borderRadius: 'var(--radius-input)',
                            fontSize: 12,
                          }}
                        />
                        <Bar dataKey="total" name="Total" fill="var(--color-chart-track)" radius={[0, 4, 4, 0]} />
                        <Bar dataKey="recovered" name="Recovered" fill="var(--color-chart-3)" radius={[0, 4, 4, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </section>

            <section className="stock-sheet">
              <div className="stock-header">
                <div>
                  <h2 className="stock-title">Skill distribution</h2>
                  <p className="stock-sub">Executed interventions across the 16-skill catalog</p>
                </div>
              </div>
              <div className="stock-body">
                {metrics.by_tool.length === 0 ? (
                  <div className="state-box"><p>No executed skills in this window.</p></div>
                ) : (
                  (() => {
                    const totalRuns = metrics.by_tool.reduce((acc, item) => acc + item.count, 0) || 1
                    return (
                      <div className="skill-chart-layout">
                        <div className="skill-donut-box">
                          <ResponsiveContainer width="100%" height="100%">
                            <PieChart>
                              <Pie
                                data={metrics.by_tool}
                                dataKey="count"
                                nameKey="tool"
                                cx="50%"
                                cy="50%"
                                outerRadius={76}
                                innerRadius={46}
                                paddingAngle={3}
                              >
                                {metrics.by_tool.map((_, idx) => (
                                  <Cell key={idx} fill={CHART_SERIES[idx % CHART_SERIES.length]} />
                                ))}
                              </Pie>
                              <Tooltip
                                contentStyle={{
                                  background: 'var(--color-cotton)',
                                  border: '1px solid var(--color-rule-2)',
                                  borderRadius: 'var(--radius-input)',
                                  fontSize: 12,
                                }}
                                formatter={(val: number, name: string) => [val, name.replace(/_/g, ' ')]}
                              />
                            </PieChart>
                          </ResponsiveContainer>
                        </div>

                        <ul className="skill-legend-list">
                          {metrics.by_tool.map((item, idx) => {
                            const share = Math.round((item.count / totalRuns) * 100)
                            const color = CHART_SERIES[idx % CHART_SERIES.length]
                            return (
                              <li key={item.tool} className="skill-legend-row">
                                <span className="skill-legend-label">
                                  <span
                                    className="skill-swatch"
                                    style={{ backgroundColor: color }}
                                    aria-hidden="true"
                                  />
                                  <span>{item.tool.replace(/_/g, ' ')}</span>
                                </span>
                                <span className="mono-figure cell-muted">
                                  {item.count} ({share}%)
                                </span>
                              </li>
                            )
                          })}
                        </ul>
                      </div>
                    )
                  })()
                )}
              </div>
            </section>
          </div>

          {/* Diagnosis Breakdown Table */}
          <section className="stock-sheet">
            <div className="stock-header">
              <div>
                <h2 className="stock-title">Diagnosis breakdown</h2>
                <p className="stock-sub">Recovery conversion rate by failure signal</p>
              </div>
              <span className="cell-muted">{metrics.by_diagnosis.length} categories</span>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Diagnosis code</th>
                    <th>Total cases</th>
                    <th>Recovered</th>
                    <th>Recovery rate</th>
                  </tr>
                </thead>
                <tbody>
                  {metrics.by_diagnosis.map((row) => (
                    <tr key={row.diagnosis_code}>
                      <td className="mono-figure">{row.diagnosis_code}</td>
                      <td className="mono-figure">{row.total}</td>
                      <td className="mono-figure" style={{ color: 'var(--color-recovered)', fontWeight: 500 }}>
                        {row.recovered}
                      </td>
                      <td>
                        <div className="flex-row">
                          <div className="progress-track">
                            <div className="progress-fill" style={{ width: `${row.recovery_rate_pct}%` }} />
                          </div>
                          <span className="mono-figure">{row.recovery_rate_pct}%</span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
