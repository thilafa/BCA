import type { ReadResult } from '@core/reader/types'
import { ENGINE_LABELS, hasReadData } from './readModel'

export interface ReadBannerProps {
  read: ReadResult
  /** title of the active contract the read matched; null for a read of a new contract */
  matchedTitle: string | null
  onReview: () => void
  onDismiss: () => void
}

/** The latest screen read: what read it, how long it took and what it belongs to. Nothing is applied from here. */
export function ReadBanner({ read, matchedTitle, onReview, onDismiss }: ReadBannerProps): React.JSX.Element {
  const engine = ENGINE_LABELS[read.engine]
  const dismiss = (
    <button type="button" className="touch-target" onClick={onDismiss}>
      DISMISS
    </button>
  )
  if (!hasReadData(read)) {
    return (
      <div className="banner red" role="alert" aria-label="Screen read failed">
        <span>
          READ FAILED · {engine}
          <small className="read-chain mono">{read.error ?? 'NOTHING RECOGNIZED — CHECK THE CROP'}</small>
        </span>
        {dismiss}
      </div>
    )
  }
  return (
    <div className="banner read-banner" role="status" aria-label="Screen read">
      <span>
        READ · {engine}
        {read.model ? ` · ${read.model}` : ''} · {(read.ms / 1000).toFixed(1)} s ·{' '}
        <b className={matchedTitle ? '' : 'notice-add'}>{matchedTitle ? `MATCHED ${matchedTitle}` : 'NEW CONTRACT'}</b>
        {read.error && <small className="read-chain mono amber">{read.error}</small>}
      </span>
      <button type="button" className="touch-target primary" onClick={onReview}>
        REVIEW
      </button>
      {dismiss}
    </div>
  )
}
