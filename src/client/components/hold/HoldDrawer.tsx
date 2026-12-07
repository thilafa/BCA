import { useEffect, useRef, type ReactNode } from 'react'
import { useEscClose } from '../../nav/escClaim'

export interface HoldDrawerProps {
  /** heading text */
  title: string
  /** dialog accessible name */
  label: string
  onClose: () => void
  children: ReactNode
}

/**
 * Side drawer of the stop view: takes focus on open; Escape, ✕ or DONE close it. Its Esc is a side panel's
 * (useEscClose): only the newest panel closes, so a contract detail open under it stays.
 */
export function HoldDrawer({ title, label, onClose, children }: HoldDrawerProps): React.JSX.Element {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => ref.current?.focus(), [])
  // a Stepper cancelling a pending edit stops the Escape before it gets here
  useEscClose(onClose)
  return (
    <aside
      ref={ref}
      className="drawer panel"
      role="dialog"
      aria-label={label}
      tabIndex={-1}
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
