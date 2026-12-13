import { formatDistanceToNow } from 'date-fns'
import { parseUtcDate, type AuditEntry } from '../api/client'

function markerClass(action: string): string {
  if (action.includes('recovered') || action.includes('executed') || action.includes('approved')) {
    return 'timeline-marker timeline-marker--ok'
  }
  if (action.includes('dnc') || action.includes('cooldown') || action.includes('contact_hours')) {
    return 'timeline-marker timeline-marker--warn'
  }
  if (action.includes('denied') || action.includes('failed') || action.includes('escalate')) {
    return 'timeline-marker timeline-marker--alert'
  }
  if (action.includes('diagnosed') || action.includes('voice')) {
    return 'timeline-marker timeline-marker--info'
  }
  return 'timeline-marker'
}

export default function AuditTimeline({ entries }: { entries: AuditEntry[] }) {
  if (!entries.length) {
    return <p className="cell-muted">No audit entries recorded yet.</p>
  }

  return (
    <div className="timeline">
      {entries.map((entry) => (
        <div key={entry.id} className="timeline-item">
          <div className={markerClass(entry.action)} aria-hidden="true" />
          <div className="timeline-meta">
            <span>{formatDistanceToNow(parseUtcDate(entry.created_at), { addSuffix: true })}</span>
            <span> by {entry.actor}</span>
          </div>
          <div className="timeline-action">{entry.action}</div>
          {entry.detail && <div className="timeline-detail">{entry.detail}</div>}
          <div className="mono-figure cell-muted" style={{ marginTop: 'var(--space-3xs)' }}>
            {entry.hash.slice(0, 16)}
          </div>
        </div>
      ))}
    </div>
  )
}
