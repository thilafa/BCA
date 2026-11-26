import { useEffect, useRef, useState } from 'react'
import { ElevatorIcon } from './icons/ElevatorIcon'

const LONG_PRESS_MS = 500
const HAS_LABEL = 'EXTERNAL FREIGHT ELEVATOR'
const NONE_LABEL = 'NO EXTERNAL ELEVATOR — LONG-PRESS TO OVERRIDE'

export interface ElevatorBadgeProps {
  has: boolean
  /**
   * When provided the badge is a button: long-press, right-click or Enter toggles the override, and a
   * location without an elevator shows a faint dashed slot instead of nothing.
   */
  onToggle?: () => void
}

/** The external freight elevator as an icon with a label popover (hover, or tap); nothing when there is none. */
export function ElevatorBadge({ has, onToggle }: ElevatorBadgeProps): React.JSX.Element | null {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const longPressFired = useRef(false)
  const touch = useRef(false)
  const root = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  const clear = (): void => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => clear, [])
  // an outside tap dismisses the popover
  useEffect(() => {
    if (!open) return
    const outside = (e: Event): void => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  if (!has && !onToggle) return null
  const label = has ? HAS_LABEL : NONE_LABEL
  const cls = `elevator-badge ${has ? 'has' : 'none slot'}`
  const popover = open && (
    <span className="elevator-popover" role="tooltip">
      {label}
    </span>
  )
  const hover = {
    onMouseEnter: () => setOpen(true),
    onMouseLeave: () => setOpen(false)
  }

  if (!onToggle) {
    return (
      <span ref={root} className={cls} role="img" aria-label={label} {...hover} onClick={() => setOpen(true)}>
        <ElevatorIcon />
        {popover}
      </span>
    )
  }

  return (
    <span ref={root} className="elevator-wrap">
      <button
        type="button"
        className={`${cls} touch-target`}
        aria-label={label}
        {...hover}
        onClick={() => {
          if (!longPressFired.current) setOpen(true)
        }}
        onPointerDown={(e) => {
          clear()
          longPressFired.current = false
          touch.current = e.pointerType === 'touch'
          timer.current = setTimeout(() => {
            timer.current = null
            longPressFired.current = true
            onToggle()
          }, LONG_PRESS_MS)
        }}
        onPointerUp={clear}
        onPointerLeave={clear}
        onPointerCancel={clear}
        onContextMenu={(e) => {
          e.preventDefault()
          // On touch the long press already toggled; its follow-up contextmenu must not toggle again.
          if (longPressFired.current || touch.current) return
          onToggle()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.repeat) onToggle()
        }}
      >
        {has && <ElevatorIcon />}
      </button>
      {popover}
    </span>
  )
}
