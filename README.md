# RevRecover AI — Revenue Recovery & Neural Voice Console

**Live Hosted Demo:** [https://revrecover-ai-demo.netlify.app](https://revrecover-ai-demo.netlify.app)

**RevRecover AI** is an automated payment recovery operations platform built for Indian subscription & SaaS merchants using Razorpay. It detects failed payments, diagnoses root causes, runs policy-governed interventions across **16 recovery skills**, places **free neural voice recovery calls**, and maintains a **tamper-evident SHA-256 audit chain**.

## Hosting Architecture

- **Hosted Production Demo (Netlify):**
  - **Frontend:** Built Vite/React SPA served from Netlify CDN (`frontend/dist`).
  - **Hosted Backend:** TypeScript serverless API at [netlify/functions/api.mts](netlify/functions/api.mts) routed at `/api/*` (implements all 16 skills, 9-rule Policy Engine, Diagnosis classifier, SHA-256 Audit Chain verification, Voice Agent turn routing, and Checkout simulation).
  - **Persistence:** `@netlify/blobs` (`revrecover-state`) stores cases, actions, policies, promises, recovery ledger, and audit logs across sessions.
  - **Voice Audio (Hosted):** Uses the browser's built-in Indian-English / Hindi Web Speech synthesis & recognition APIs with zero external cost.
- **Local Full-Stack Mode (FastAPI + SQLite + `edge-tts`):**
  - **Backend:** Python FastAPI (`backend/app/main.py`) with zero-config SQLite (`sqlite+aiosqlite`) or PostgreSQL + RLS.
  - **Voice Audio (Local):** Synthesizes downloadable Indian neural MP3 clips via free `edge-tts` (`en-IN-NeerjaNeural`, `en-IN-PrabhatNeural`, `hi-IN-SwaraNeural`, `hi-IN-MadhurNeural`).

## What's Included

- **Zero-Docker Quickstart:** Runs out of the box on SQLite (`sqlite+aiosqlite`) with automatic Indian fintech demo data (`Kinetix Cloud India`), while preserving full PostgreSQL + Row-Level Security support.
- **16 Policy-Governed Recovery Skills:**
  - *Payment & Billing:* `create_payment_link`, `generate_upi_qr_intent`, `offer_discount_link`, `switch_payment_rail`, `resend_invoice`, `send_mandate_update_link`
  - *Voice & Outreach:* `place_voice_recovery_call`, `send_whatsapp_nudges`, `send_recovery_email`, `send_recovery_sms`
  - *Intelligence & Retention:* `schedule_smart_retry`, `run_churn_risk_scoring`, `pause_subscription_grace`, `offer_payment_plan`, `log_promise_to_pay`, `escalate_to_human`
- **Free Neural Audio / Voice Agent:** Powered by `edge-tts` (`en-IN-NeerjaNeural`, `en-IN-PrabhatNeural`, `hi-IN-SwaraNeural`, `hi-IN-MadhurNeural`) with automatic browser Web Speech API fallback, microphone speech recognition, English/Hinglish intent routing, and live backend skill execution.
- **Humanized Light UI (Coral / Razorpay + CRED Aesthetic):** Warm paper and cotton stock sheets, espresso KPI summary band, tactile letterpress buttons, full loading/empty/error states, and zero-config merchant discovery.

## Quick Start (Local Prototype)

### Option A — One-Command Launch (Windows PowerShell)

```powershell
.\start-demo.ps1
```

This starts:
- **Frontend Console:** `http://127.0.0.1:5173`
- **Backend API & Swagger:** `http://127.0.0.1:8000/docs`

### Option B — Manual Launch

```bash
# 1. Backend
cd backend
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# 2. Frontend (in a second terminal)
cd frontend
npm install
npm run dev -- --host 127.0.0.1 --port 5173
```

> **Optional Environment Keys:** The prototype works with zero API keys in Demo Mode. To enable live Groq LLM tool selection or live Razorpay test links, set `GROQ_API_KEY`, `RAZORPAY_KEY_ID`, and `RAZORPAY_KEY_SECRET` in `backend/.env` and set `DEMO_MODE=false`.

## Client Demo Flow

1. **Overview (`/`):** Inspect the Recovery Ledger KPIs, active recovery queue, and diagnosis breakdown. Click **Run agent** on any open case to watch autonomous skill selection.
2. **Simulate Failed Payment (Sidebar button or Checkout Lab `/checkout`):** Inject a live payment failure and jump directly into the diagnosed Risk Case.
3. **Neural Voice Agent (`/voice-agent`):** Pick a case and an Indian voice persona (`Neerja`, `Prabhat`, `Swara`, or `Madhur`), click **Start recovery call**, listen to the live MP3 greeting, and respond via microphone or quick reply buttons to trigger `generate_upi_qr_intent`, `log_promise_to_pay`, or `offer_discount_link`.
4. **Agent Skills (`/skills`):** Browse all 16 skills and test any skill directly against an open case.
5. **Policies (`/policies`) & Audit Log (`/audit`):** Toggle between 24x7 demo guardrails and strict IST business hours, then click **Verify hash chain** to prove cryptographic audit integrity.

## Tests

```bash
cd backend
python -m pytest -v
```

## License

MIT License
