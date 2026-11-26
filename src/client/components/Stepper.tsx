import { useEffect, useState } from 'react'

export interface StepperProps {
  value: number
  min: number
  max: number
  step: number
  /** when given, the only values the buttons step through (ascending); `step` is then unused */
  values?: number[]
  onCommit: (value: number) => void
  /** Outline amber while the pending value differs from the committed one. */
  amberWhenEdited?: boolean
  label?: string
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))
const decimals = (n: number): number => (String(n).split('.')[1] ?? '').length

/** Touch number editor: edits stay local until confirmed (check button or Enter); Escape or cancel discards them. */
export function Stepper({ value, min, max, step, values, onCommit, amberWhenEdited, label }: StepperProps): React.JSX.Element {
  const [pending, setPending] = useState<number | null>(null)
  const shown = pending ?? value
  const edited = pending !== null && pending !== value

  // Drop a stale pending value once the committed value catches up with it.
  useEffect(() => setPending((p) => (p === value ? null : p)), [value])

  const nudge = (dir: 1 | -1): void => {
    if (values && values.length > 0) {
      const to = dir === 1 ? values.find((v) => v > shown) : [...values].reverse().find((v) => v < shown)
      if (to !== undefined) setPending(clamp(to, min, max))
      return
    }
    const places = Math.max(decimals(step), decimals(shown))
    setPending(clamp(Number((shown + dir * step).toFixed(places)), min, max))
  }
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
        if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) confirm()
        else if (e.key === 'Escape' && pending !== null) {
          // the Escape is used up: an enclosing drawer stays open
          e.stopPropagation()
          cancel()
        }
      }}
    >
      <button type="button" className="touch-target" aria-label="Decrease" disabled={shown <= min || (values !== undefined && !values.some((v) => v < shown))} onClick={() => nudge(-1)}>
        −
      </button>
      <output className="stepper-value mono" data-testid="stepper-value" aria-live="polite">
        {shown}
      </output>
      <button type="button" className="touch-target" aria-label="Increase" disabled={shown >= max || (values !== undefined && !values.some((v) => v > shown))} onClick={() => nudge(1)}>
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
