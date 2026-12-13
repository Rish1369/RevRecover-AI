import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { X } from 'lucide-react'
import { api } from '../api/client'
import { useMerchant } from '../context/MerchantContext'

const FAILURE_PRESETS = [
  {
    label: 'Insufficient funds (UPI/Debit)',
    code: 'BAD_REQUEST_ERROR.PAYMENT_INSUFFICIENT_FUNDS',
    reason: 'Account balance insufficient during auto-debit',
    sourceType: 'payment_failure',
  },
  {
    label: 'Expired corporate card',
    code: 'BAD_REQUEST_ERROR.PAYMENT_CARD_INVALID_EXPIRY_DATE',
    reason: 'Saved Visa card expired this month',
    sourceType: 'subscription',
  },
  {
    label: 'Issuing bank declined',
    code: 'BAD_REQUEST_ERROR.PAYMENT_DECLINED_BY_BANK',
    reason: '3DS risk check declined by issuing bank',
    sourceType: 'payment_failure',
  },
  {
    label: 'Gateway timeout',
    code: 'GATEWAY_ERROR',
    reason: 'Upstream bank gateway timed out',
    sourceType: 'payment_failure',
  },
]

export default function SimulateFailureModal() {
  const { merchantId, simulateOpen, closeSimulateModal, triggerRefresh } = useMerchant()
  const navigate = useNavigate()

  const [customerName, setCustomerName] = useState('Neha Kapoor')
  const [customerEmail, setCustomerEmail] = useState('neha.kapoor@example.in')
  const [customerPhone, setCustomerPhone] = useState('+919820998877')
  const [amountRupees, setAmountRupees] = useState(14999)
  const [presetIdx, setPresetIdx] = useState(0)
  const [autoRun, setAutoRun] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!simulateOpen) return null

  const preset = FAILURE_PRESETS[presetIdx]

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!merchantId) return
    setSubmitting(true)
    setError(null)
    try {
      const result = await api.cases.simulateFailure({
        merchant_id: merchantId,
        customer_name: customerName.trim() || 'Demo Customer',
        customer_email: customerEmail.trim() || 'demo@example.in',
        customer_phone: customerPhone.trim() || '+919820998877',
        amount_paise: Math.max(100, Math.round(amountRupees * 100)),
        error_code: preset.code,
        error_reason: preset.reason,
        source_type: preset.sourceType,
        auto_run_agent: autoRun,
      })
      triggerRefresh()
      closeSimulateModal()
      navigate(`/cases/${result.case.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="sim-modal-title">
      <div className="stock-sheet modal-sheet">
        <div className="stock-header">
          <div>
            <h2 id="sim-modal-title" className="stock-title">Simulate failed payment</h2>
            <p className="stock-sub">Inject a live Razorpay failure event and trigger autonomous recovery</p>
          </div>
          <button
            type="button"
            className="btn btn--quiet btn--sm"
            onClick={closeSimulateModal}
            aria-label="Close modal"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <form className="stock-body section-stack" onSubmit={handleSubmit}>
          <div>
            <label className="field-label" htmlFor="sim-name">Customer name</label>
            <input
              id="sim-name"
              className="input"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              required
            />
          </div>

          <div className="grid-2">
            <div>
              <label className="field-label" htmlFor="sim-email">Email</label>
              <input
                id="sim-email"
                type="email"
                className="input"
                value={customerEmail}
                onChange={(e) => setCustomerEmail(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="field-label" htmlFor="sim-phone">Phone (India)</label>
              <input
                id="sim-phone"
                className="input"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="grid-2">
            <div>
              <label className="field-label" htmlFor="sim-amount">Amount (INR)</label>
              <input
                id="sim-amount"
                type="number"
                min={1}
                className="input"
                value={amountRupees}
                onChange={(e) => setAmountRupees(Number(e.target.value))}
                required
              />
            </div>
            <div>
              <label className="field-label" htmlFor="sim-reason">Failure diagnosis trigger</label>
              <select
                id="sim-reason"
                className="select"
                value={presetIdx}
                onChange={(e) => setPresetIdx(Number(e.target.value))}
              >
                {FAILURE_PRESETS.map((p, idx) => (
                  <option key={p.code} value={idx}>{p.label}</option>
                ))}
              </select>
            </div>
          </div>

          <label className="flex-row" style={{ cursor: 'pointer', fontSize: 'var(--text-sm)' }}>
            <input
              type="checkbox"
              checked={autoRun}
              onChange={(e) => setAutoRun(e.target.checked)}
            />
            <span>Run autonomous AI recovery skill immediately</span>
          </label>

          {error && (
            <div className="notice-bar notice-bar--alert" role="alert">
              <span>{error}</span>
            </div>
          )}

          <div className="flex-between">
            <button type="button" className="btn btn--quiet" onClick={closeSimulateModal}>
              Cancel
            </button>
            <button type="submit" className="btn btn--ink" disabled={submitting} aria-busy={submitting}>
              {submitting ? 'Creating case…' : 'Inject failed payment'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
