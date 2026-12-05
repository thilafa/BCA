import { useEffect, useRef, useState } from 'react'
import { classes, useControl } from './useControl'

/** The hold a guarded key needs before it sends (§6.4). */
export const GUARD_HOLD_MS = 2000

/** GUARDED: EJECT and EXIT, the small red striped keys. Pressable on this PC only. */
export function GuardedKeys(): React.JSX.Element {
  return (
    <div className="grds">
      <GuardedKey id="eject" label="EJECT" />
      <GuardedKey id="exit" label="EXIT" />
    </div>
  )
}

/**
 * A guarded key: held, its bar fills over 2 s (`.hold`) and the press is sent when it completes; released or left
 * before, nothing is sent. A click (or the keyboard) alone never sends. Pending, it pulses amber and no hold starts (R27).
 */
function GuardedKey({ id, label }: { id: 'eject' | 'exit'; label: string }): React.JSX.Element {
  const control = useControl(id)
  // the timer fires after renders the closure did not see: it presses with the control as it is then
  const latest = useRef(control)
  latest.current = control
  const [holding, setHolding] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cancel = (): void => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
    setHolding(false)
  }
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current)
    },
    []
  )
  const start = (): void => {
    if (!control.enabled || control.pending || timer.current !== null) return
    setHolding(true)
    timer.current = setTimeout(() => {
      timer.current = null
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
    >
      {label}
    </button>
  )
}
