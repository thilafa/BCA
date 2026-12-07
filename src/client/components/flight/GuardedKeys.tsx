import { useEffect, useId, useRef, useState } from 'react'
import { classes, useControl } from './useControl'

/** The hold a guarded key needs before it sends (§6.4). */
export const GUARD_HOLD_MS = 2000
/** A lifted guard cover closes by itself after this long without a hold (physicality pass, 2026-12-07). */
export const GUARD_COVER_MS = 5000

/** GUARDED: EJECT and EXIT, the small red striped keys, each under a hinged cover. Pressable on this PC only. */
export function GuardedKeys(): React.JSX.Element {
  return (
    <div className="grds">
      <GuardedKey id="eject" label="EJECT" />
      <GuardedKey id="exit" label="EXIT" />
    </div>
  )
}

/**
 * A guarded key under its hinged cover. The cover must be lifted first (a tap, or Enter / Space on it); only then is
 * the key reachable. Held, its bar fills over 2 s (`.hold`) and the press is sent when it completes; released or left
 * before, nothing is sent. A click (or the keyboard) on the key alone never sends. Pending, it pulses amber and no
 * hold starts (R27). The hold is abandoned when its continuity is lost: the window loses focus or is hidden, the key
 * loses its pointer capture, it becomes disabled or pending, or its cover closes. Only a new pointer down starts
 * another (I3). The cover adds a step and never removes one: it closes by itself 5 s after it is lifted unless a
 * hold is running, after a press is sent, and when the window loses focus or is hidden, or the key becomes disabled
 * or pending; it cannot be lifted while the key is disabled or pending.
 */
function GuardedKey({ id, label }: { id: 'eject' | 'exit'; label: string }): React.JSX.Element {
  const control = useControl(id)
  const usable = control.enabled && !control.pending
  // the timer fires after renders the closure did not see: it presses with the control as it is then
  const latest = useRef(control)
  latest.current = control
  const [open, setOpen] = useState(false)
  const [holding, setHolding] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** removes the window and document listeners of the running hold */
  const unlisten = useRef<(() => void) | null>(null)
  const keyId = useId()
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
  // disabled, pending or covered mid-hold: the hold is over, and coming back does not revive it
  useEffect(() => {
    if (!usable || !open) cancel()
  }, [usable, open])
  // disabled or pending: the cover closes
  useEffect(() => {
    if (!usable) setOpen(false)
  }, [usable])
  // lifted with no hold running: it closes by itself
  useEffect(() => {
    if (!open || holding) return
    const t = setTimeout(() => setOpen(false), GUARD_COVER_MS)
    return () => clearTimeout(t)
  }, [open, holding])
  // lifted: the window losing focus or the document hidden closes it
  useEffect(() => {
    if (!open) return
    const close = (): void => setOpen(false)
    const hidden = (): void => {
      if (document.visibilityState === 'hidden') close()
    }
    window.addEventListener('blur', close)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('blur', close)
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [open])
  // no explicit pointer capture: it would stop pointerleave, and leaving the key must end the hold. A touch pointer's
  // implicit capture still ends it when lost (onLostPointerCapture)
  const start = (): void => {
    if (!open || !control.enabled || control.pending || timer.current !== null) return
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
      setOpen(false)
      void latest.current.press()
    }, GUARD_HOLD_MS)
  }
  return (
    <div className={classes('gslot', open && 'open')}>
      <button
        type="button"
        id={keyId}
        className={classes('grd', control.pending && 'pend', holding && usable && open && 'hold')}
        disabled={!control.enabled || !open}
        onPointerDown={start}
        onPointerUp={cancel}
        onPointerLeave={cancel}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
      >
        {label}
      </button>
      <button
        type="button"
        className={classes('gcov', open && 'open', control.pending && 'pend')}
        aria-label={`Lift the ${label} guard`}
        aria-expanded={open}
        aria-controls={keyId}
        disabled={!usable}
        onClick={() => {
          if (usable) setOpen((o) => !o)
        }}
      >
        <span aria-hidden="true">{label}</span>
      </button>
    </div>
  )
}
