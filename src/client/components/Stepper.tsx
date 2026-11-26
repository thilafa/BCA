import { useState } from 'react'

export interface StepperProps {
  value: number
  min: number
  max: number
  step: number
  onCommit: (value: number) => void
  /** Outline amber while the pending value differs from the committed one. */
  amberWhenEdited?: boolean
  label?: string
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))

/** Touch number editor: edits stay local until confirmed (check button or Enter); Escape or cancel discards them. */
export function Stepper({ value, min, max, step, onCommit, amberWhenEdited, label }: StepperProps): React.JSX.Element {
  const [pending, setPending] = useState<number | null>(null)
  const shown = pending ?? value
  const edited = pending !== null && pending !== value

  const nudge = (dir: 1 | -1): void => setPending(clamp(shown + dir * step, min, max))
  const confirm = (): void => {
    if (pending !== null && pending !== value) onCommit(pending)
    setPending(null)
  }
  const cancel = (): void => setPending(null)

  return (
    <div
      role="group"
      aria-label={label ?? 'Stepper'}
      className="stepper"
      data-edited={amberWhenEdited && edited ? 'true' : undefined}
      onKeyDown={(e) => {
        if (e.key === 'Enter') confirm()
        else if (e.key === 'Escape') cancel()
      }}
    >
      <button type="button" className="touch-target" aria-label="Decrease" disabled={shown <= min} onClick={() => nudge(-1)}>
        −
      </button>
      <output className="stepper-value mono" data-testid="stepper-value" aria-live="polite">
        {shown}
      </output>
      <button type="button" className="touch-target" aria-label="Increase" disabled={shown >= max} onClick={() => nudge(1)}>
        +
      </button>
      {edited && (
        <>
          <button type="button" className="touch-target confirm" aria-label="Confirm" onClick={confirm}>
            ✓
          </button>
          <button type="button" className="touch-target" aria-label="Cancel" onClick={cancel}>
            ✕
          </button>
        </>
      )}
    </div>
  )
}
