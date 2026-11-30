import type { ReadResult } from '@core/reader/types'
import { CAPTURE_NO_CROP, READ_TIMED_OUT } from '@shared/protocol'
import { ERROR_BANNER_MS, useAutoHide } from './banners'
import { ENGINE_LABELS, hasReadData } from './readModel'

export interface ReadBannerProps {
  read: ReadResult
  /** title of the one active contract the read matches now; null for a new contract or an ambiguous match */
  matchedTitle: string | null
  /** how many active contracts the read may belong to when it matches several (REVIEW asks which) */
  choices?: number
  /** no active contract matches, but one of the read's title has ended this run: REVIEW restores it or asks (CF-R2, CF-R4) */
  ended?: { title: string; status: string } | null
  onReview: () => void
  onDismiss: () => void
  /** opens calibration; given only on the PC running BCA, where a read without a crop can be fixed */
  onCalibrate?: () => void
}

/** The latest screen read: what read it, how long it took and what it belongs to. Nothing is applied from here. */
export function ReadBanner({ read, matchedTitle, choices = 0, ended = null, onReview, onDismiss, onCalibrate }: ReadBannerProps): React.JSX.Element {
  const engine = ENGINE_LABELS[read.engine]
  // READ FAILED and READ TIMED OUT are errors: they go by themselves; a read to review waits for REVIEW or DISMISS
  useAutoHide(!hasReadData(read), ERROR_BANNER_MS, onDismiss, read.id)
  const dismiss = (
    <button type="button" className="touch-target" onClick={onDismiss}>
      DISMISS
    </button>
  )
  // the OCR worker stalled and was restarted: nothing failed for good, the owner just scans again
  if (!hasReadData(read) && read.error === READ_TIMED_OUT) {
    return (
      <div className="banner amber" role="status" aria-label="Read timed out">
        <span>{READ_TIMED_OUT}</span>
        {dismiss}
      </div>
    )
  }
  if (!hasReadData(read)) {
    return (
      <div className="banner red" role="alert" aria-label="Screen read failed">
        <span>
          READ FAILED · {engine}
          <small className="read-chain mono">{read.error ?? 'NOTHING RECOGNIZED — CHECK THE CROP'}</small>
        </span>
        {onCalibrate && read.error === CAPTURE_NO_CROP && (
          <button type="button" className="touch-target primary" onClick={onCalibrate}>
            CALIBRATE
          </button>
        )}
        {dismiss}
      </div>
    )
  }
  const match = matchedTitle ? `MATCHED ${matchedTitle}` : choices > 1 ? `${choices} POSSIBLE CONTRACTS` : ended ? `${ended.status.toUpperCase()} · ${ended.title}` : 'NEW CONTRACT'
  return (
    <div className="banner read-banner" role="status" aria-label="Screen read">
      <span>
        READ · {engine}
        {read.model ? ` · ${read.model}` : ''} · {(read.ms / 1000).toFixed(1)} s ·{' '}
        <b className={matchedTitle || choices > 1 || ended ? '' : 'notice-add'}>{match}</b>
        {read.error && <small className="read-chain mono amber">{read.error}</small>}
      </span>
      <button type="button" className="touch-target primary" onClick={onReview}>
        REVIEW
      </button>
      {dismiss}
    </div>
  )
}
