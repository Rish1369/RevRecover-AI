import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Mic, MicOff, PhoneCall, PhoneOff, Send, Volume2 } from 'lucide-react'
import {
  api,
  formatINR,
  resolveAudioUrl,
  type RiskCase,
  type VoicePersona,
} from '../api/client'
import StatusBadge from '../components/StatusBadge'
import { useMerchant } from '../context/MerchantContext'

interface TranscriptTurn {
  id: string
  role: 'agent' | 'customer'
  text: string
  intent?: string
  sentiment?: string
  skill?: string
  audioUrl?: string | null
  output?: Record<string, unknown>
}

interface SpeechRecognitionInstance {
  lang: string
  interimResults: boolean
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: (() => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}

export default function VoiceAgent() {
  const { merchantId, triggerRefresh } = useMerchant()
  const [searchParams] = useSearchParams()
  const preselectedCaseId = searchParams.get('caseId') || ''

  const [cases, setCases] = useState<RiskCase[]>([])
  const [selectedCaseId, setSelectedCaseId] = useState(preselectedCaseId)
  const [personas, setPersonas] = useState<VoicePersona[]>([])
  const [tones, setTones] = useState<Array<{ id: string; label: string }>>([])
  const [persona, setPersona] = useState('en-IN-NeerjaNeural')
  const [tone, setTone] = useState('empathetic')

  const [callId, setCallId] = useState<string | null>(null)
  const [caseStatus, setCaseStatus] = useState<string>('')
  const [transcript, setTranscript] = useState<TranscriptTurn[]>([])
  const [suggestedReplies, setSuggestedReplies] = useState<string[]>([])
  const [utterance, setUtterance] = useState('')
  const [speaking, setSpeaking] = useState(false)
  const [listening, setListening] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null)

  useEffect(() => {
    api.voice.personas().then((res) => {
      setPersonas(res.personas)
      setTones(res.tones)
    })
  }, [])

  useEffect(() => {
    if (!merchantId) return
    api.cases.list(merchantId).then((list) => {
      const open = list.filter((c) => c.status !== 'recovered')
      const pool = open.length > 0 ? open : list
      setCases(pool)
      if (!selectedCaseId && pool.length > 0) {
        setSelectedCaseId(pool[0].id)
        setCaseStatus(pool[0].status)
      } else if (selectedCaseId) {
        const match = list.find((c) => c.id === selectedCaseId)
        if (match) setCaseStatus(match.status)
      }
    })
  }, [merchantId, selectedCaseId])

  function playTurnAudio(audioPath: string | null, fallbackText: string, useBrowserFallback: boolean) {
    const resolved = resolveAudioUrl(audioPath)
    if (resolved && audioRef.current) {
      audioRef.current.src = resolved
      setSpeaking(true)
      audioRef.current
        .play()
        .catch(() => {
          speakWithWebSpeech(fallbackText)
        })
      return
    }
    if (useBrowserFallback) {
      speakWithWebSpeech(fallbackText)
    }
  }

  function speakWithWebSpeech(text: string) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
    window.speechSynthesis.cancel()
    const utter = new SpeechSynthesisUtterance(text)
    utter.lang = persona.startsWith('hi-IN') ? 'hi-IN' : 'en-IN'
    utter.onstart = () => setSpeaking(true)
    utter.onend = () => setSpeaking(false)
    utter.onerror = () => setSpeaking(false)
    window.speechSynthesis.speak(utter)
  }

  async function handleStartCall() {
    if (!merchantId || !selectedCaseId) return
    setBusy(true)
    setError(null)
    try {
      const res = await api.voice.startCall({
        merchant_id: merchantId,
        case_id: selectedCaseId,
        persona,
        tone,
      })
      setCallId(res.call_id)
      setSuggestedReplies(res.suggested_replies)
      setTranscript([
        {
          id: `${Date.now()}-open`,
          role: 'agent',
          text: res.script,
          audioUrl: res.audio_url,
          skill: 'place_voice_recovery_call',
        },
      ])
      playTurnAudio(res.audio_url, res.script, res.fallback_tts)
      triggerRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleCustomerReply(textToSend: string) {
    const trimmed = textToSend.trim()
    if (!trimmed || !merchantId || !selectedCaseId) return
    setUtterance('')
    setBusy(true)
    setError(null)

    const recentHistory = transcript.slice(-8).map((t) => ({ role: t.role, text: t.text }))
    const customerTurn: TranscriptTurn = {
      id: `${Date.now()}-cust`,
      role: 'customer',
      text: trimmed,
    }
    setTranscript((prev) => [...prev, customerTurn])

    try {
      const res = await api.voice.respond({
        merchant_id: merchantId,
        case_id: selectedCaseId,
        call_id: callId,
        utterance: trimmed,
        persona,
        tone,
        history: recentHistory,
      })
      setCaseStatus(res.case_status)
      const agentTurn: TranscriptTurn = {
        id: `${Date.now()}-agent`,
        role: 'agent',
        text: res.reply_text,
        intent: res.detected_intent,
        sentiment: res.sentiment,
        skill: res.triggered_skill,
        audioUrl: res.audio_url,
        output: res.action_result,
      }
      setTranscript((prev) => [...prev, agentTurn])
      playTurnAudio(res.audio_url, res.reply_text, res.fallback_tts)
      triggerRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  function handleEndCall() {
    if (audioRef.current) {
      audioRef.current.pause()
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }
    setSpeaking(false)
    setCallId(null)
  }

  function toggleMic() {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop()
      setListening(false)
      return
    }
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance
    }
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition
    if (!SpeechRec) {
      setError('Browser microphone speech recognition is unavailable here; type or click a reply preset below.')
      return
    }
    const rec = new SpeechRec()
    rec.lang = persona.startsWith('hi-IN') ? 'hi-IN' : 'en-IN'
    rec.interimResults = false
    rec.onresult = (event) => {
      const spoken = event.results[0]?.[0]?.transcript || ''
      if (spoken) {
        handleCustomerReply(spoken)
      }
    }
    rec.onerror = () => setListening(false)
    rec.onend = () => setListening(false)
    recognitionRef.current = rec
    setListening(true)
    rec.start()
  }

  const activeCase = cases.find((c) => c.id === selectedCaseId)

  return (
    <div className="page section-stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Neural voice recovery studio</h1>
          <p className="page-subtitle">
            Free Microsoft Edge neural audio calls with live intent routing and policy-checked skill execution
          </p>
        </div>
        {caseStatus && <StatusBadge status={caseStatus} />}
      </div>

      <audio
        ref={audioRef}
        onPlay={() => setSpeaking(true)}
        onEnded={() => setSpeaking(false)}
        onPause={() => setSpeaking(false)}
      />

      {error && (
        <div className="notice-bar notice-bar--alert" role="alert">
          <span>{error}</span>
        </div>
      )}

      <div className="grid-voice">
        {/* Left Control Column */}
        <section className="stock-sheet stock-body section-stack">
          <div>
            <label className="field-label" htmlFor="voice-case-select">Target risk case</label>
            <select
              id="voice-case-select"
              className="select"
              value={selectedCaseId}
              onChange={(e) => {
                setSelectedCaseId(e.target.value)
                const match = cases.find((c) => c.id === e.target.value)
                if (match) setCaseStatus(match.status)
                setCallId(null)
                setTranscript([])
              }}
            >
              {cases.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.customer_name ?? 'Customer'} — {formatINR(c.amount_paise)} ({c.diagnosis_code ?? c.status})
                </option>
              ))}
            </select>
          </div>

          {activeCase && (
            <dl className="kv-list">
              <dt>Phone</dt>
              <dd className="mono-figure">{activeCase.customer_phone ?? '—'}</dd>
              <dt>Diagnosis</dt>
              <dd className="mono-figure">{activeCase.diagnosis_code ?? '—'}</dd>
              <dt>Amount</dt>
              <dd className="mono-figure">{formatINR(activeCase.amount_paise)}</dd>
            </dl>
          )}

          <div>
            <label className="field-label" htmlFor="voice-persona-select">Voice persona (free Indian neural)</label>
            <select
              id="voice-persona-select"
              className="select"
              value={persona}
              onChange={(e) => setPersona(e.target.value)}
            >
              {personas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.language}) — {p.style}
                </option>
              ))}
            </select>
          </div>

          <div>
            <span className="field-label">Call tone</span>
            <div className="groove" role="group" aria-label="Voice tone">
              {(tones.length ? tones : [
                { id: 'empathetic', label: 'Empathetic' },
                { id: 'plain', label: 'Plain' },
                { id: 'firm', label: 'Firm' },
              ]).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`groove-btn${tone === t.id ? ' is-active' : ''}`}
                  onClick={() => setTone(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-row">
            {!callId ? (
              <button
                type="button"
                className="btn btn--ink"
                style={{ flex: 1 }}
                disabled={!selectedCaseId || busy}
                aria-busy={busy}
                onClick={handleStartCall}
              >
                <PhoneCall size={15} aria-hidden="true" />
                <span>{busy ? 'Dialing & synthesizing…' : 'Start recovery call'}</span>
              </button>
            ) : (
              <button type="button" className="btn btn--danger" style={{ flex: 1 }} onClick={handleEndCall}>
                <PhoneOff size={15} aria-hidden="true" />
                <span>End call</span>
              </button>
            )}
          </div>
        </section>

        {/* Right Live Call & Transcript Column */}
        <section className="stock-sheet">
          <div className="stock-header">
            <div>
              <h2 className="stock-title">
                {callId ? `Live call ${callId}` : 'Ready to dial'}
              </h2>
              <p className="stock-sub">
                Speak via microphone or click a customer reply to watch backend skills execute live
              </p>
            </div>
            <div className="waveform-bar-row" aria-hidden="true">
              {[0, 1, 2, 3, 4, 5, 6].map((idx) => (
                <span
                  key={idx}
                  className={`waveform-bar${speaking ? ' is-speaking' : ''}`}
                  style={{ animationDelay: `${idx * 90}ms` }}
                />
              ))}
            </div>
          </div>

          <div className="stock-body section-stack">
            <div className="transcript-log">
              {transcript.length === 0 ? (
                <div className="state-box" style={{ padding: 'var(--space-lg)' }}>
                  <p>Start a recovery call on the left to hear the neural voice agent greet the customer.</p>
                </div>
              ) : (
                transcript.map((turn) => (
                  <div
                    key={turn.id}
                    className={`bubble ${turn.role === 'agent' ? 'bubble--agent' : 'bubble--customer'}`}
                  >
                    <div className="bubble-role">
                      {turn.role === 'agent' ? 'RevRecover voice agent' : 'Customer'}
                      {turn.intent ? ` (intent: ${turn.intent}, ${turn.sentiment})` : ''}
                    </div>
                    <div>{turn.text}</div>
                    {turn.skill && turn.skill !== 'none' && (
                      <div className="mono-figure cell-muted" style={{ marginTop: 'var(--space-xs)' }}>
                        Skill triggered: {turn.skill}
                      </div>
                    )}
                    {turn.audioUrl && (
                      <button
                        type="button"
                        className="btn btn--quiet btn--sm"
                        style={{ marginTop: 'var(--space-xs)' }}
                        onClick={() => playTurnAudio(turn.audioUrl ?? null, turn.text, true)}
                      >
                        <Volume2 size={13} aria-hidden="true" />
                        <span>Replay audio</span>
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>

            {callId && (
              <>
                {suggestedReplies.length > 0 && (
                  <div>
                    <div className="field-label">One-click customer simulation replies</div>
                    <div className="flex-row">
                      {suggestedReplies.map((reply) => (
                        <button
                          key={reply}
                          type="button"
                          className="btn btn--card btn--sm"
                          disabled={busy}
                          onClick={() => handleCustomerReply(reply)}
                        >
                          {reply}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <form
                  className="flex-row"
                  onSubmit={(e) => {
                    e.preventDefault()
                    handleCustomerReply(utterance)
                  }}
                >
                  <label className="visually-hidden" htmlFor="voice-utterance">Customer response</label>
                  <input
                    id="voice-utterance"
                    className="input"
                    style={{ flex: '1 1 260px' }}
                    placeholder="Type or speak customer response (English or Hinglish)…"
                    value={utterance}
                    onChange={(e) => setUtterance(e.target.value)}
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className={`btn ${listening ? 'btn--danger' : 'btn--card'}`}
                    onClick={toggleMic}
                    aria-label={listening ? 'Stop microphone' : 'Speak via microphone'}
                  >
                    {listening ? <MicOff size={15} aria-hidden="true" /> : <Mic size={15} aria-hidden="true" />}
                    <span>{listening ? 'Listening…' : 'Mic'}</span>
                  </button>
                  <button type="submit" className="btn btn--ink" disabled={busy || !utterance.trim()}>
                    <Send size={14} aria-hidden="true" />
                    <span>Send</span>
                  </button>
                </form>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
