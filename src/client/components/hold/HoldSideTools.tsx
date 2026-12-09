import { useEffect, useRef, useState } from 'react'
import { UndoButton } from '../route/StopAdvance'

export interface HoldSideToolsProps {
  onUndo: () => void
  undoBusy: boolean
  /** PARTIAL TURN-IN in the MORE menu: absent without a stop on view, disabled while nothing can be turned in */
  partial?: { disabled: boolean; onOpen: () => void }
  /** ADJUST ABOARD in the MORE menu */
  onAboard: () => void
}

/**
 * The Hold side column's tools row (hold cockpit): UNDO, the same button as Route's and the Manifest's, and MORE ▾,
 * a small menu with PARTIAL TURN-IN and ADJUST ABOARD, each opening its drawer. The menu closes on a choice, a click
 * or tap outside it, and Esc; while open it claims the Esc (`data-esc-claim`), so the BCA menu and the side panels
 * leave that Esc to it.
 */
export function HoldSideTools({ onUndo, undoBusy, partial, onAboard }: HoldSideToolsProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent): void => {
      if (wrap.current && e.target instanceof Node && !wrap.current.contains(e.target)) setOpen(false)
    }
    // bubble phase: the other Esc handlers saw this menu's claim at their capture phase and left the Esc alone
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.repeat || e.defaultPrevented) return
      e.preventDefault()
      setOpen(false)
      more.current?.focus()
    }
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', key)
    }
  }, [open])
  const choose = (action: () => void): void => {
    setOpen(false)
    action()
  }
  return (
    <div className="hold-side-tools">
      <UndoButton onUndo={onUndo} busy={undoBusy} />
      <div className="hold-more" ref={wrap}>
        <button
          ref={more}
          type="button"
          className={`touch-target hold-more-button${open ? ' on' : ''}`}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          MORE ▾
        </button>
        {open && (
          <div className="hold-more-menu" role="menu" aria-label="More" data-esc-claim="">
            {partial && (
              <button type="button" role="menuitem" className="touch-target" disabled={partial.disabled} onClick={() => choose(partial.onOpen)}>
                PARTIAL TURN-IN
              </button>
            )}
            <button type="button" role="menuitem" className="touch-target" onClick={() => choose(onAboard)}>
              ADJUST ABOARD
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
