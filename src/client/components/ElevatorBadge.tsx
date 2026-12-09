import { useEffect, useRef } from 'react'
import { ElevatorIcon } from './icons/ElevatorIcon'
import { useLabelPopover } from './LabelPopover'

const LONG_PRESS_MS = 500
const HAS_LABEL = 'EXTERNAL FREIGHT ELEVATOR'
const NONE_LABEL = 'NO EXTERNAL ELEVATOR — LONG-PRESS TO OVERRIDE'
/** the button's name without an elevator: the keyboard's way (Enter or Space) beside the long press */
const NONE_BUTTON_LABEL = 'NO EXTERNAL ELEVATOR — LONG-PRESS OR ENTER TO OVERRIDE'

export interface ElevatorBadgeProps {
  has: boolean
  /**
   * When provided the badge is a button: long-press, right-click, Enter or Space toggles the override, and a
   * location without an elevator shows a faint dashed slot instead of nothing.
   */
  onToggle?: () => void
  /** a ~14 px icon that sits inline with text (the route stop card); the tap area stays 56 px, invisible */
  compact?: boolean
}

/** The external freight elevator as an icon with a label popover (hover, or tap); nothing when there is none. */
export function ElevatorBadge({ has, onToggle, compact = false }: ElevatorBadgeProps): React.JSX.Element | null {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const longPressFired = useRef(false)
  const touch = useRef(false)
  const clear = (): void => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => clear, [])
  const label = has ? HAS_LABEL : NONE_LABEL
  const { root, setOpen, popover } = useLabelPopover(label)
  if (!has && !onToggle) return null
  const cls = `elevator-badge ${has ? 'has' : 'none slot'}${compact ? ' compact' : ''}`
  const icon = <ElevatorIcon size={compact ? 14 : undefined} />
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
        {icon}
        {popover}
      </span>
    )
  }

  return (
    <span ref={root} className="elevator-wrap">
      <button
        type="button"
        className={`${cls} touch-target`}
        aria-label={has ? HAS_LABEL : NONE_BUTTON_LABEL}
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
          // Space does what Enter does (its click, on keyup, then opens the label as Enter's does)
          if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) onToggle()
        }}
      >
        {has && icon}
      </button>
      {popover}
    </span>
  )
}
