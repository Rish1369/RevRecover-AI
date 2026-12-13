import { useCallback, useEffect, useState } from 'react'
import { Lock, ShieldCheck } from 'lucide-react'
import { api, type AuditEntry } from '../api/client'
import AuditTimeline from '../components/AuditTimeline'
import { useMerchant } from '../context/MerchantContext'

const ACTOR_FILTERS = ['all', 'agent', 'voice_agent', 'policy_engine', 'attribution', 'system', 'human']

export default function AuditPage() {
  const { merchantId, refreshTrigger } = useMerchant()
  const [entries, setEntries] = useState<AuditEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [actorFilter, setActorFilter] = useState('all')
  const [chainValidity, setChainValidity] = useState<{ chain_valid: boolean; message: string } | null>(null)
  const [verifying, setVerifying] = useState(false)

  const loadAudit = useCallback(() => {
    if (!merchantId) return
    setLoading(true)
    api.audit
      .list(merchantId)
      .then(setEntries)
      .finally(() => setLoading(false))
  }, [merchantId])

  useEffect(() => {
    loadAudit()
  }, [loadAudit, refreshTrigger])

  async function handleVerify() {
    if (!merchantId) return
    setVerifying(true)
    try {
      const result = await api.audit.verifyChain(merchantId)
      setChainValidity(result)
    } finally {
      setVerifying(false)
    }
  }

  const visible = actorFilter === 'all' ? entries : entries.filter((e) => e.actor === actorFilter)

  return (
    <div className="page section-stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Audit log</h1>
          <p className="page-subtitle">Tamper-evident SHA-256 hash-chained record of every agent and policy decision</p>
        </div>

        <button
          type="button"
          className="btn btn--ink"
          onClick={handleVerify}
          disabled={verifying || !merchantId}
          aria-busy={verifying}
        >
          <Lock size={15} aria-hidden="true" />
          <span>{verifying ? 'Verifying chain…' : 'Verify hash chain'}</span>
        </button>
      </div>

      {chainValidity && (
        <div
          className={`notice-bar ${chainValidity.chain_valid ? 'notice-bar--ok' : 'notice-bar--alert'}`}
          role="status"
        >
          <div className="flex-row">
            <ShieldCheck size={16} aria-hidden="true" />
            <span>{chainValidity.message}</span>
          </div>
          {chainValidity.chain_valid && <span className="paid-stamp">Verified</span>}
        </div>
      )}

      <div className="groove" role="group" aria-label="Filter audit log by actor">
        {ACTOR_FILTERS.map((actor) => (
          <button
            key={actor}
            type="button"
            className={`groove-btn${actorFilter === actor ? ' is-active' : ''}`}
            onClick={() => setActorFilter(actor)}
          >
            {actor === 'all' ? 'All actors' : actor.replace(/_/g, ' ')}
          </button>
        ))}
      </div>

      <section className="stock-sheet stock-body">
        {loading ? (
          <div className="section-stack">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="skeleton" style={{ width: '100%' }} />
            ))}
          </div>
        ) : (
          <AuditTimeline entries={visible} />
        )}
      </section>
    </div>
  )
}
