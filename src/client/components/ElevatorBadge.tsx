import { useEffect, useRef } from 'react'

const LONG_PRESS_MS = 500

export interface ElevatorBadgeProps {
  has: boolean
  /** When provided the badge is a button: long-press, right-click or Enter toggles the override. */
  onToggle?: () => void
}

export function ElevatorBadge({ has, onToggle }: ElevatorBadgeProps): React.JSX.Element {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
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
      title="Long-press to override"
      onPointerDown={() => {
        clear()
        timer.current = setTimeout(() => {
          timer.current = null
          onToggle()
        }, LONG_PRESS_MS)
      }}
      onPointerUp={clear}
      onPointerLeave={clear}
      onPointerCancel={clear}
      onContextMenu={(e) => {
        e.preventDefault()
        onToggle()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onToggle()
      }}
    >
      {text}
    </button>
  )
}
