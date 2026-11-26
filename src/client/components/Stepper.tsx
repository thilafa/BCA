import { useEffect, useRef, useState } from 'react'
import { selectOnFocusProps } from './selectOnFocus'

export interface StepperProps {
  value: number
  min: number
  max: number
  step: number
  /** when given, the only values the buttons step through and the field accepts (ascending); `step` is then unused */
  values?: number[]
  /** adds a second pair of buttons that move by this much (ignored with `values`) */
  bigStep?: number
  onCommit: (value: number) => void
  /** Outline amber while the pending value differs from the committed one. */
  amberWhenEdited?: boolean
  label?: string
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))
const decimals = (n: number): number => (String(n).split('.')[1] ?? '').length

/**
 * Number editor: type a value or step it with the buttons. Edits stay local until confirmed (check button, Enter,
 * or leaving the field with a valid value); Escape or cancel discards them. An invalid value is outlined red and
 * never committed.
 */
export function Stepper({ value, min, max, step, values, bigStep, onCommit, amberWhenEdited, label }: StepperProps): React.JSX.Element {
  /** the text being edited; null while showing the committed value */
  const [draft, setDraft] = useState<string | null>(null)
  const [reselect, setReselect] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const text = draft ?? String(value)
  const edited = draft !== null && draft !== String(value)
  const parsed = text !== '' && Number.isFinite(Number(text)) ? Number(text) : null
  const valid = parsed !== null && parsed >= min && parsed <= max && (!values || values.includes(parsed))
  const invalid = edited && !valid
  /** where the buttons start from */
  const base = parsed ?? value

  // Drop a stale draft once the committed value catches up with it.
  useEffect(() => setDraft((d) => (d !== null && d !== '' && Number(d) === value ? null : d)), [value])

  // after a commit or revert the next typing replaces the value, so the field selects it again once it has rendered
  useEffect(() => {
    // never after a blur: select() on a field that lost focus to another one would pull focus back
    if (reselect > 0 && input.current && document.activeElement === input.current) input.current.select()
  }, [reselect])

  const move = (dir: 1 | -1, size: number): void => {
    const places = Math.max(decimals(size), decimals(base))
    setDraft(String(clamp(Number((base + dir * size).toFixed(places)), min, max)))
  }
  const nudge = (dir: 1 | -1): void => {
    if (values && values.length > 0) {
      const to = dir === 1 ? values.find((v) => v > base) : [...values].reverse().find((v) => v < base)
      if (to !== undefined) setDraft(String(clamp(to, min, max)))
      return
    }
    move(dir, step)
  }
  const confirm = (): void => {
    if (edited && valid) onCommit(parsed)
    if (!edited || valid) {
      setDraft(null)
      setReselect((n) => n + 1)
    }
  }
  const cancel = (): void => {
    setDraft(null)
    setReselect((n) => n + 1)
  }
  const fractional = decimals(step) > 0
  const big = bigStep !== undefined && !values
  const canDown = base > min && (values === undefined || values.some((v) => v < base))
  const canUp = base < max && (values === undefined || values.some((v) => v > base))

  return (
    <div
      role="group"
      aria-label={label ?? 'Stepper'}
      className="stepper"
      data-edited={amberWhenEdited && edited ? 'true' : undefined}
      data-invalid={invalid ? 'true' : undefined}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) confirm()
        else if (e.key === 'Escape' && draft !== null) {
          // the Escape is used up: an enclosing drawer stays open
          e.stopPropagation()
          cancel()
        }
      }}
    >
      {big && (
        <button type="button" className="touch-target" aria-label={`Decrease ${bigStep}`} disabled={base <= min} onClick={() => move(-1, bigStep)}>
          −{bigStep}
        </button>
      )}
      <button type="button" className="touch-target" aria-label="Decrease" disabled={!canDown} onClick={() => nudge(-1)}>
        −
      </button>
      <input
        className="stepper-value mono"
        data-testid="stepper-value"
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-label={`${label ?? 'Stepper'} value`}
        aria-invalid={invalid ? true : undefined}
        ref={input}
        value={text}
        {...selectOnFocusProps}
        onMouseUp={(e) => {
          // with nothing being edited a click selects the value (typing replaces it); with a draft it places the caret
          if (draft === null) {
            e.currentTarget.select()
            e.preventDefault()
          } else selectOnFocusProps.onMouseUp(e)
        }}
        onChange={(e) => {
          const raw = e.target.value.replace(fractional ? /[^\d.]/g : /\D/g, '')
          setDraft(raw.replace(/^([^.]*\.[^.]*)\..*$/, '$1'))
        }}
        onBlur={(e) => {
          // moving to one of the stepper's own buttons is not leaving it
          if (!e.currentTarget.parentElement?.contains(e.relatedTarget as Node | null)) confirm()
        }}
      />
      <button type="button" className="touch-target" aria-label="Increase" disabled={!canUp} onClick={() => nudge(1)}>
        +
      </button>
      {big && (
        <button type="button" className="touch-target" aria-label={`Increase ${bigStep}`} disabled={base >= max} onClick={() => move(1, bigStep)}>
          +{bigStep}
        </button>
      )}
      {edited && (
        <>
          <button type="button" className="touch-target confirm" aria-label="Confirm" disabled={!valid} onClick={confirm}>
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
