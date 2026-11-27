import type { LogHint } from '@core/log/stopConfirm'
import { logHintText } from './routeModel'

export interface LogHintLinesProps {
  hints: LogHint[]
  busy: boolean
  /** one tap: STOP DONE for the part the game log covered (or SCU HERE? first for an estimate) */
  onConfirm: (hint: LogHint) => void
}

/** The next stop's GAME LOG lines: cyan-outlined, each one tap (Polish 2 §1). Nothing when there are none. */
export function LogHintLines({ hints, busy, onConfirm }: LogHintLinesProps): React.JSX.Element | null {
  if (hints.length === 0) return null
  return (
    <div className="log-hints">
      {hints.map((hint) => {
        const { text, detail } = logHintText(hint)
        return (
          <button key={hint.keys.join(' ')} type="button" className="log-hint touch-target" disabled={busy} onClick={() => onConfirm(hint)}>
            <span className="log-hint-text">{text}</span>
            {detail && (
              <span className="log-hint-detail mono" title={detail}>
                {detail}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
