import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { formatDistanceToNow } from 'date-fns'
import { Plus, RefreshCw } from 'lucide-react'
import { api, formatINR, parseUtcDate, type RiskCase } from '../api/client'
import StatusBadge from '../components/StatusBadge'
import { useMerchant } from '../context/MerchantContext'

const STATUS_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'diagnosed', label: 'Diagnosed' },
  { id: 'monitoring', label: 'Monitoring' },
  { id: 'recovered', label: 'Recovered' },
  { id: 'escalated', label: 'Escalated' },
  { id: 'closed_unrecovered', label: 'Closed' },
]

export default function Cases() {
  const { merchantId, refreshTrigger, openSimulateModal } = useMerchant()
  const navigate = useNavigate()

  const [cases, setCases] = useState<RiskCase[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [statusFilter, setStatusFilter] = useState('all')
  const [search, setSearch] = useState('')

  const loadCases = useCallback(() => {
    if (!merchantId) return
    setLoading(true)
    setError(null)
    api.cases
      .list(merchantId, statusFilter !== 'all' ? { status: statusFilter } : {})
      .then(setCases)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoading(false))
  }, [merchantId, statusFilter])

  useEffect(() => {
    loadCases()
  }, [loadCases, refreshTrigger])

  const filtered = cases.filter((c) => {
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return (
      c.source_id?.toLowerCase().includes(q) ||
      c.customer_email?.toLowerCase().includes(q) ||
      c.customer_name?.toLowerCase().includes(q) ||
      c.diagnosis_code?.toLowerCase().includes(q)
    )
  })

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Risk cases</h1>
          <p className="page-subtitle">Active and historical revenue recovery cases</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn--ink" onClick={openSimulateModal}>
            <Plus size={15} aria-hidden="true" />
            <span>Simulate failed payment</span>
          </button>
        </div>
      </div>

      <div className="flex-between" style={{ marginBottom: 'var(--space-md)' }}>
        <div style={{ flex: '1 1 280px', maxWidth: 340 }}>
          <label className="visually-hidden" htmlFor="cases-search">Search cases</label>
          <input
            id="cases-search"
            className="input"
            placeholder="Search customer, source ID, or diagnosis…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="groove" role="group" aria-label="Filter by case status">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`groove-btn${statusFilter === f.id ? ' is-active' : ''}`}
              onClick={() => setStatusFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="notice-bar notice-bar--alert" style={{ marginBottom: 'var(--space-md)' }} role="alert">
          <span>{error}</span>
          <button type="button" className="btn btn--quiet btn--sm" onClick={loadCases}>
            <RefreshCw size={14} aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      <div className="stock-sheet">
        {loading ? (
          <div className="stock-body section-stack">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="skeleton" style={{ width: '100%' }} />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="state-box">
            <p>No cases match this filter.</p>
            <button type="button" className="btn btn--card" onClick={openSimulateModal}>
              Simulate failure
            </button>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Source</th>
                  <th>Customer</th>
                  <th>Amount</th>
                  <th>Diagnosis</th>
                  <th>Status</th>
                  <th>Attempts</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => (
                  <tr
                    key={c.id}
                    className="is-clickable"
                    onClick={() => navigate(`/cases/${c.id}`)}
                  >
                    <td>
                      <div style={{ fontWeight: 500 }}>{c.source_type.replace(/_/g, ' ')}</div>
                      <div className="mono-figure cell-muted">{c.source_id ?? '—'}</div>
                    </td>
                    <td>
                      <div style={{ fontWeight: 500 }}>{c.customer_name ?? '—'}</div>
                      <div className="cell-muted">{c.customer_email ?? ''}</div>
                    </td>
                    <td className="mono-figure">{formatINR(c.amount_paise)}</td>
                    <td>
                      <div className="mono-figure">{c.diagnosis_code ?? '—'}</div>
                      {c.diagnosis_confidence != null && (
                        <div className="cell-muted">{Math.round(c.diagnosis_confidence * 100)}% confidence</div>
                      )}
                    </td>
                    <td><StatusBadge status={c.status} /></td>
                    <td className="mono-figure">{c.attempts_count}</td>
                    <td className="cell-muted">
                      {formatDistanceToNow(parseUtcDate(c.created_at), { addSuffix: true })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
