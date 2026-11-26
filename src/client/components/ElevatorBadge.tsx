import { useEffect, useRef } from 'react'

const LONG_PRESS_MS = 500

export interface ElevatorBadgeProps {
  has: boolean
  /** When provided the badge is a button: long-press, right-click or Enter toggles the override. */
  onToggle?: () => void
}

export function ElevatorBadge({ has, onToggle }: ElevatorBadgeProps): React.JSX.Element {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const longPressFired = useRef(false)
  const touch = useRef(false)
  const clear = (): void => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => clear, [])

  const cls = `elevator-badge ${has ? 'has' : 'none'}`
  const text = has ? 'EXT ELEV' : 'NO EXT ELEV'
  if (!onToggle) return <span className={cls}>{text}</span>

  return (
    <button
      type="button"
      className={`${cls} touch-target`}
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
      <span>{text}</span>
      <span className="hold-hint" aria-hidden="true">
        HOLD
      </span>
    </button>
  )
}
