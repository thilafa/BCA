import { useEffect, useState } from 'react'
import { Stepper } from '../Stepper'
import type { ScuHereLeg } from './holdModel'

/** what the stepper accepts: the total check is the card's, so an amount over it is shown, never swallowed */
const ANY_AMOUNT = 99999

export interface ScuHereCardProps {
  leg: ScuHereLeg
  busy: boolean
  onConfirm: (scu: number) => void
  onNoneHere: () => void
}

/**
 * SCU HERE? at a pickup whose amount is not known: the amount prefilled (an estimate amber, a deduced
 * value plain), a stepper by ±1 and the contract's largest box with free entry, CONFIRM and NONE HERE.
 * An amount over the contract total is refused here, in red, and nothing is sent.
 */
export function ScuHereCard({ leg, busy, onConfirm, onNoneHere }: ScuHereCardProps): React.JSX.Element {
  const [value, setValue] = useState(leg.scu)
  /** the owner entered the amount: it is theirs, no longer the estimate */
  const [entered, setEntered] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const amber = leg.kind === 'estimated' && !entered
  // a re-estimate (another device, another leg recorded) moves the prefill, never the owner's entry
  useEffect(() => {
    if (!entered) setValue(leg.scu)
  }, [leg.scu, entered])

  const confirm = (): void => {
    if (value > leg.max) {
      setError(`MORE THAN THE CONTRACT TOTAL (${leg.scuTotal} SCU)`)
      return
    }
    setError(null)
    onConfirm(value)
  }

  return (
    <section className="scu-here panel" aria-label="SCU HERE?">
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
            onCommit={(v) => {
              setValue(v)
              setEntered(true)
              setError(null)
            }}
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
