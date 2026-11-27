import { useEffect, useRef, type ReactNode } from 'react'

export interface HoldDrawerProps {
  /** heading text */
  title: string
  /** dialog accessible name */
  label: string
  onClose: () => void
  children: ReactNode
}

/** Side drawer of the stop view: takes focus on open; Escape, ✕ or DONE close it. */
export function HoldDrawer({ title, label, onClose, children }: HoldDrawerProps): React.JSX.Element {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => ref.current?.focus(), [])
  return (
    <aside
      ref={ref}
      className="drawer panel"
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={(e) => {
        // a Stepper cancelling a pending edit stops the Escape before it gets here
        if (e.key === 'Escape') onClose()
      }}
    >
      <header className="drawer-head">
        <h2>{title}</h2>
        <button type="button" className="touch-target" aria-label="Close" onClick={onClose}>
          ✕
        </button>
      </header>
      <div className="drawer-body">{children}</div>
      <footer className="drawer-foot">
        <button type="button" className="primary touch-target" onClick={onClose}>
          DONE
        </button>
      </footer>
    </aside>
  )
}
