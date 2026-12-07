import type { ReadResult } from '@core/reader/types'
import { CAPTURE_BLACK_FRAME, CAPTURE_NO_CROP, CAPTURE_WINDOW_NOT_FOUND, READ_TIMED_OUT } from '@shared/protocol'
import { ERROR_BANNER_MS, useAutoHide } from './banners'
import { CaptureThumb } from './CaptureThumb'
import { ENGINE_LABELS, hasReadData } from './readModel'
import { needsText } from './readNeeds'

/** where the read on show sits in the queue of reads waiting for review (1-based), and the moves to its neighbours */
export interface ReadQueuePosition {
  at: number
  of: number
  /** absent on the first read */
  onPrev?: () => void
  /** absent on the last read */
  onNext?: () => void
}

/** a read that failed before a frame was taken: there is no capture to show */
const CAPTURE_ERRORS: ReadonlySet<string> = new Set([CAPTURE_WINDOW_NOT_FOUND, CAPTURE_BLACK_FRAME, CAPTURE_NO_CROP])

/** `2/3`: the read's place in the queue; nothing with one read */
export const queueCount = (queue?: ReadQueuePosition): string => (queue && queue.of > 1 ? ` ${queue.at}/${queue.of}` : '')

/** ‹ › between the reads waiting for review; nothing with one read */
export function ReadQueueNav({ queue }: { queue?: ReadQueuePosition }): React.JSX.Element | null {
  if (!queue || queue.of < 2) return null
  return (
    <>
      <button type="button" className="touch-target" aria-label="Previous read" disabled={!queue.onPrev} onClick={queue.onPrev}>
        ‹
      </button>
      <button type="button" className="touch-target" aria-label="Next read" disabled={!queue.onNext} onClick={queue.onNext}>
        ›
      </button>
    </>
  )
}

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
  /** the read's place among the reads waiting for review */
  queue?: ReadQueuePosition
}

/**
 * The screen read on show: what read it, how long it took, what it belongs to and what it still needs; with several
 * reads waiting, which one of them it is. Nothing is applied from here.
 */
export function ReadBanner({ read, matchedTitle, choices = 0, ended = null, onReview, onDismiss, onCalibrate, queue }: ReadBannerProps): React.JSX.Element {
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
        {!CAPTURE_ERRORS.has(read.error ?? '') && <CaptureThumb readId={read.id} />}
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
  const needs = needsText(read.fields)
  return (
    <div className="banner read-banner" role="status" aria-label="Screen read">
      <CaptureThumb readId={read.id} />
      <span>
        READ{queueCount(queue)} · {engine}
        {read.model ? ` · ${read.model}` : ''} · {(read.ms / 1000).toFixed(1)} s ·{' '}
        <b className={matchedTitle || choices > 1 || ended ? '' : 'notice-add'}>{match}</b>
        {needs.length > 0 && <small className="read-chain amber">NEEDS: {needs.join(', ')}</small>}
        {read.error && <small className="read-chain mono amber">{read.error}</small>}
      </span>
      <button type="button" className="touch-target primary" onClick={onReview}>
        REVIEW
      </button>
      <button type="button" className="touch-target" onClick={onDismiss}>
        DISCARD
      </button>
      <ReadQueueNav queue={queue} />
    </div>
  )
}
