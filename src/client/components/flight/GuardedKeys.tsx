import { useEffect, useId, useRef, useState } from 'react'
import { classes, useControl } from './useControl'

/** The hold a guarded key needs before it sends (§6.4). */
export const GUARD_HOLD_MS = 2000

/** GUARDED: EJECT and EXIT, the small red striped keys. Pressable on this PC only. */
export function GuardedKeys(): React.JSX.Element {
  const hintId = useId()
  return (
    <div className="grds">
      <GuardedKey id="eject" label="EJECT" hintId={hintId} />
      <GuardedKey id="exit" label="EXIT" hintId={hintId} />
      {/* the keys' description for a screen reader (never drawn; out of the flex row, being absolute) */}
      <span id={hintId} className="visually-hidden">
        HOLD 2 S
      </span>
    </div>
  )
}

/**
 * A guarded key: held, its bar fills over 2 s (`.hold`) and the press is sent when it completes; released or left
 * before, nothing is sent. A pointer or Space/Enter holds it (an auto-repeated key starts nothing); a click alone never
 * sends. Pending, it pulses amber and no hold starts (R27). The hold is abandoned when its continuity is lost: the
 * window loses focus or is hidden, the key loses its pointer capture or the focus, or it becomes disabled or pending.
 * Only a new pointer down or key press starts another (I3).
 */
function GuardedKey({ id, label, hintId }: { id: 'eject' | 'exit'; label: string; hintId: string }): React.JSX.Element {
  const control = useControl(id)
  // the timer fires after renders the closure did not see: it presses with the control as it is then
  const latest = useRef(control)
  latest.current = control
  const [holding, setHolding] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** removes the window and document listeners of the running hold */
  const unlisten = useRef<(() => void) | null>(null)
  const stop = (): void => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
    unlisten.current?.()
    unlisten.current = null
  }
  const cancel = (): void => {
    stop()
    setHolding(false)
  }
  useEffect(() => stop, [])
  // disabled or pending mid-hold: the hold is over, and coming back does not revive it
  useEffect(() => {
    if (!control.enabled || control.pending) cancel()
  }, [control.enabled, control.pending])
  // no explicit pointer capture: it would stop pointerleave, and leaving the key must end the hold. A touch pointer's
  // implicit capture still ends it when lost (onLostPointerCapture)
  const start = (): void => {
    if (!control.enabled || control.pending || timer.current !== null) return
    const hidden = (): void => {
      if (document.visibilityState === 'hidden') cancel()
    }
    window.addEventListener('blur', cancel)
    document.addEventListener('visibilitychange', hidden)
    unlisten.current = () => {
      window.removeEventListener('blur', cancel)
      document.removeEventListener('visibilitychange', hidden)
    }
    setHolding(true)
    timer.current = setTimeout(() => {
      stop()
      setHolding(false)
      void latest.current.press()
    }, GUARD_HOLD_MS)
  }
  return (
    <button
      type="button"
      className={classes('grd', control.pending && 'pend', holding && control.enabled && !control.pending && 'hold')}
      disabled={!control.enabled}
      onPointerDown={start}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) start()
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') cancel()
      }}
      onBlur={cancel}
      aria-describedby={hintId}
    >
      {label}
    </button>
  )
}
