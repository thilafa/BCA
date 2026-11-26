import { useEffect, useLayoutEffect, useRef, useState } from 'react'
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
  const pop = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const clear = (): void => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => clear, [])
  // an outside tap (or a scroll) dismisses the popover
  useEffect(() => {
    if (!open) return
    const outside = (e: Event): void => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const close = (): void => setOpen(false)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('scroll', close, true)
    }
  }, [open])
  // fixed to the viewport so no scroll container clips it; right-aligned to the icon, clamped on screen
  useLayoutEffect(() => {
    if (!open || !root.current || !pop.current) return setPos(null)
    const a = root.current.getBoundingClientRect()
    const p = pop.current.getBoundingClientRect()
    const margin = 8
    const left = Math.max(margin, Math.min(a.right - p.width, window.innerWidth - p.width - margin))
    const below = a.bottom + 6
    const top = Math.max(margin, below + p.height > window.innerHeight - margin ? a.top - 6 - p.height : below)
    setPos({ top, left })
  }, [open])

  if (!has && !onToggle) return null
  const label = has ? HAS_LABEL : NONE_LABEL
  const cls = `elevator-badge ${has ? 'has' : 'none slot'}`
  const popover = open && (
    <span ref={pop} className="elevator-popover" role="tooltip" style={pos ?? { top: 0, left: 0, visibility: 'hidden' }}>
      {label}
    </span>
  )
  const hover = {
    onMouseEnter: () => setOpen(true),
    onMouseLeave: () => setOpen(false)
  }

  if (!onToggle) {
    return (
      <span ref={root} className={cls} role="img" aria-label={label} {...hover} onClick={(e) => {
          // inside a clickable option the tap shows the label and does not select the option
          e.stopPropagation()
          setOpen(true)
        }}
      >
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
