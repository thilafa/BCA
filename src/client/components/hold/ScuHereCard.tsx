import { useEffect, useRef } from 'react'
import { Stepper } from '../Stepper'
import { typedInvalid, type ScuHereLeg } from './holdModel'

/** what the stepper accepts: the total check is the card's, so an amount over it is shown, never swallowed */
const ANY_AMOUNT = 99999

export interface ScuHereCardProps {
  leg: ScuHereLeg
  /** the amount the owner typed and has not confirmed yet (kept by the stop view, which STOP COMPLETE reads) */
  typed: number | undefined
  busy: boolean
  onType: (scu: number) => void
  onConfirm: (scu: number) => void
  onNoneHere: () => void
  /** changes (> 0) when a STOP button needs this amount first: the amount field takes the focus */
  focusRequest?: number
}

/**
 * SCU HERE? at a pickup whose amount is not known: the amount prefilled (an estimate amber, a deduced
 * value plain), a stepper by ±1 and the contract's largest box with free entry, CONFIRM and NONE HERE.
 * An amount over the contract total shows in red as soon as it is entered, and CONFIRM sends nothing.
 * A re-estimate (another device, another leg recorded) moves the prefill, never the owner's entry.
 */
export function ScuHereCard({ leg, typed, busy, onType, onConfirm, onNoneHere, focusRequest = 0 }: ScuHereCardProps): React.JSX.Element {
  /** the owner entered the amount: it is theirs, no longer the estimate */
  const entered = typed !== undefined
  const value = typed ?? leg.scu
  const error = typedInvalid(leg, typed) ? `MORE THAN THE CONTRACT TOTAL (${leg.scuTotal} SCU)` : null
  const amber = leg.kind === 'estimated' && !entered
  const root = useRef<HTMLElement>(null)
  useEffect(() => {
    if (focusRequest) root.current?.querySelector('input')?.focus()
  }, [focusRequest])

  const confirm = (): void => {
    if (error === null) onConfirm(value)
  }

  return (
    <section ref={root} className="scu-here panel" aria-label="SCU HERE?">
      <h2 className="checklist-title">SCU HERE?</h2>
      <p className="scu-here-what">
        <span>{leg.commodity}</span>
        <span className="mono"> · {leg.contract}</span>
      </p>
      <div className="scu-here-amount">
        <div className={`scu-here-value${amber ? ' amber' : ''}`} data-testid="scu-here-value">
          <Stepper
            value={value}
            min={0}
            max={ANY_AMOUNT}
            step={1}
            bigStep={leg.maxBox > 1 ? leg.maxBox : undefined}
            label="SCU here"
            onCommit={onType}
          />
        </div>
        {!entered && <span className={`est-badge mono${amber ? ' amber' : ' plain'}`}>{leg.kind === 'deduced' ? 'DEDUCED' : 'EST'}</span>}
      </div>
      {leg.kind === 'deduced' && leg.scu === 0 && !entered && <p className="amber">NOTHING LEFT TO COLLECT?</p>}
      {error && (
        <p className="red-text" role="alert">
          {error}
        </p>
      )}
      <div className="scu-here-actions">
        <button type="button" className="touch-target" disabled={busy} onClick={onNoneHere}>
          NONE HERE
        </button>
        <button type="button" className="primary touch-target" disabled={busy} onClick={confirm}>
          CONFIRM
        </button>
      </div>
    </section>
  )
}
