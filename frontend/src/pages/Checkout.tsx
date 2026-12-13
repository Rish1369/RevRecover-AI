import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, CreditCard, Zap } from 'lucide-react'
import { api, formatINR } from '../api/client'
import { useMerchant } from '../context/MerchantContext'

declare global {
  interface Window {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Razorpay: any
  }
}

const RAZORPAY_KEY_ID = import.meta.env.VITE_RAZORPAY_KEY_ID as string | undefined
const AMOUNT_PRESETS = [499, 2499, 9999, 24999]

type PaymentState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'success'; paymentId: string; amount: number; demoMode?: boolean }
  | { kind: 'error'; message: string }

function useRazorpayScript() {
  const loaded = useRef(false)
  useEffect(() => {
    if (loaded.current || document.getElementById('razorpay-script')) return
    const script = document.createElement('script')
    script.id = 'razorpay-script'
    script.src = 'https://checkout.razorpay.com/v1/checkout.js'
    script.async = true
    document.body.appendChild(script)
    loaded.current = true
  }, [])
}

export default function Checkout() {
  useRazorpayScript()
  const { merchantId, triggerRefresh } = useMerchant()
  const navigate = useNavigate()

  const [amountRupees, setAmountRupees] = useState(2499)
  const [customerName, setCustomerName] = useState('Rohan Deshmukh')
  const [state, setState] = useState<PaymentState>({ kind: 'idle' })

  async function handlePay() {
    const amountPaise = Math.round(amountRupees * 100)
    if (amountPaise < 100) {
      setState({ kind: 'error', message: 'Minimum payment amount is ₹1.' })
      return
    }

    setState({ kind: 'loading' })
    let order: Awaited<ReturnType<typeof api.payments.createOrder>>
    try {
      order = await api.payments.createOrder(amountPaise)
    } catch (err) {
      setState({ kind: 'error', message: `Failed to create order: ${String(err)}` })
      return
    }

    if (order.demo_mode || !RAZORPAY_KEY_ID || !window.Razorpay) {
      try {
        const verification = await api.payments.verifyPayment({
          razorpay_order_id: order.order_id,
          razorpay_payment_id: `pay_demo_${Math.random().toString(36).slice(2, 10)}`,
          razorpay_signature: 'demo_sig',
        })
        setState({
          kind: 'success',
          paymentId: verification.payment_id,
          amount: amountPaise,
          demoMode: true,
        })
      } catch (err) {
        setState({ kind: 'error', message: String(err) })
      }
      return
    }

    const themeInk = getComputedStyle(document.documentElement)
      .getPropertyValue('--color-ink')
      .trim()

    const rzp = new window.Razorpay({
      key: RAZORPAY_KEY_ID,
      amount: order.amount,
      currency: order.currency,
      name: 'RevRecover',
      description: 'Subscription Checkout',
      order_id: order.order_id,
      handler: async (response: {
        razorpay_payment_id: string
        razorpay_order_id: string
        razorpay_signature: string
      }) => {
        try {
          const verification = await api.payments.verifyPayment(response)
          if (verification.success) {
            setState({ kind: 'success', paymentId: verification.payment_id, amount: amountPaise })
          } else {
            setState({ kind: 'error', message: 'Signature verification failed.' })
          }
        } catch (err) {
          setState({ kind: 'error', message: String(err) })
        }
      },
      modal: {
        ondismiss: () => setState((prev) => (prev.kind === 'loading' ? { kind: 'idle' } : prev)),
      },
      theme: themeInk ? { color: themeInk } : undefined,
    })

    rzp.on('payment.failed', (resp: { error: { description: string } }) => {
      setState({ kind: 'error', message: `Payment failed: ${resp.error.description}` })
    })
    rzp.open()
  }

  async function handleSimulateDropoffFailure() {
    if (!merchantId) return
    setState({ kind: 'loading' })
    try {
      const res = await api.cases.simulateFailure({
        merchant_id: merchantId,
        customer_name: customerName.trim() || 'Rohan Deshmukh',
        customer_email: 'rohan.checkout@example.in',
        customer_phone: '+919765401188',
        amount_paise: Math.max(100, Math.round(amountRupees * 100)),
        error_code: 'BAD_REQUEST_ERROR.PAYMENT_INSUFFICIENT_FUNDS',
        error_reason: 'Checkout card debit declined due to insufficient funds',
        source_type: 'payment_failure',
        auto_run_agent: true,
      })
      triggerRefresh()
      navigate(`/cases/${res.case.id}`)
    } catch (err) {
      setState({ kind: 'error', message: String(err) })
    }
  }

  return (
    <div className="page section-stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Razorpay checkout lab</h1>
          <p className="page-subtitle">
            Test a verified payment or simulate a live payment failure to watch the AI recovery agent react
          </p>
        </div>
      </div>

      <div className="grid-2" style={{ alignItems: 'start' }}>
        <section className="stock-sheet">
          <div className="stock-header">
            <div>
              <h2 className="stock-title">Payment simulation sheet</h2>
              <p className="stock-sub">Standard Razorpay order flow with instant Demo Mode fallback</p>
            </div>
            <span className="badge badge-monitoring">Test mode</span>
          </div>

          <div className="stock-body section-stack">
            <div>
              <span className="field-label">Quick rupee presets</span>
              <div className="groove" role="group" aria-label="Amount presets">
                {AMOUNT_PRESETS.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    className={`groove-btn${amountRupees === amt ? ' is-active' : ''}`}
                    onClick={() => setAmountRupees(amt)}
                  >
                    {formatINR(amt * 100)}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid-2">
              <div>
                <label className="field-label" htmlFor="checkout-customer">Customer name</label>
                <input
                  id="checkout-customer"
                  className="input"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                />
              </div>
              <div>
                <label className="field-label" htmlFor="checkout-amount">Amount (INR)</label>
                <input
                  id="checkout-amount"
                  type="number"
                  min={1}
                  className="input mono-figure"
                  value={amountRupees}
                  onChange={(e) => setAmountRupees(Number(e.target.value))}
                  disabled={state.kind === 'loading'}
                />
              </div>
            </div>

            {(state.kind === 'idle' || state.kind === 'loading') && (
              <div className="flex-row">
                <button
                  type="button"
                  className="btn btn--ink"
                  style={{ flex: 1 }}
                  disabled={state.kind === 'loading'}
                  aria-busy={state.kind === 'loading'}
                  onClick={handlePay}
                >
                  <CreditCard size={15} aria-hidden="true" />
                  <span>{state.kind === 'loading' ? 'Processing…' : `Pay ${formatINR(amountRupees * 100)}`}</span>
                </button>
                <button
                  type="button"
                  className="btn btn--card"
                  style={{ flex: 1 }}
                  disabled={state.kind === 'loading' || !merchantId}
                  onClick={handleSimulateDropoffFailure}
                >
                  <Zap size={15} aria-hidden="true" />
                  <span>Trigger AI failure</span>
                </button>
              </div>
            )}

            {state.kind === 'success' && (
              <div className="notice-bar notice-bar--ok" role="status">
                <div>
                  <div className="flex-row" style={{ fontWeight: 600 }}>
                    <CheckCircle2 size={16} aria-hidden="true" />
                    <span>Payment verified ({formatINR(state.amount)})</span>
                  </div>
                  <div className="mono-figure cell-muted" style={{ marginTop: 'var(--space-2xs)' }}>
                    Payment ID: {state.paymentId}
                  </div>
                </div>
                <button type="button" className="btn btn--card btn--sm" onClick={() => setState({ kind: 'idle' })}>
                  Reset
                </button>
              </div>
            )}

            {state.kind === 'error' && (
              <div className="notice-bar notice-bar--alert" role="alert">
                <div className="flex-row">
                  <AlertTriangle size={16} aria-hidden="true" />
                  <span>{state.message}</span>
                </div>
                <button type="button" className="btn btn--quiet btn--sm" onClick={() => setState({ kind: 'idle' })}>
                  Try again
                </button>
              </div>
            )}
          </div>
        </section>

        <section className="stock-sheet stock-body section-stack">
          <h2 className="stock-title">How the checkout recovery loop works</h2>
          <dl className="kv-list">
            <dt>Step 1</dt>
            <dd>POST /payments/create-order creates a Razorpay order (or Demo Mode order when keys are unset).</dd>
            <dt>Step 2</dt>
            <dd>Clicking Pay completes hosted checkout and runs HMAC-SHA256 verification.</dd>
            <dt>Step 3</dt>
            <dd>Clicking Fail &amp; trigger AI recovery injects a payment.failed event, diagnoses it, selects from 16 skills, checks merchant policies, and routes you to the live case.</dd>
          </dl>
        </section>
      </div>
    </div>
  )
}
