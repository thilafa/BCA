import type { ReactNode } from 'react'
import type { PieceBox } from './overlayModel'

export interface OverlayBarProps {
  text: string
  /** where it is drawn (already kept on the display) */
  box: PieceBox
  editing: boolean
  opacity: number
  /** measures the bar, for keeping it on the display */
  measure: (el: HTMLElement | null) => void
  /** the edit-mode grip (DRAG), null while playing */
  chrome: ReactNode
  /** the PC reader's status line (READING 1/2 ...), under the text while it is not idle */
  status?: string | null
}

/** The next-stop bar (§5.6): `AT EVERUS HARBOR · NEXT ▸ RUIN STATION`, centred on its `x`. */
export function OverlayBar({ text, box, editing, opacity, measure, chrome, status = null }: OverlayBarProps): React.JSX.Element {
  return (
    <section
      ref={measure}
      className={`overlay-piece overlay-bar${editing ? ' editing' : ''}`}
      aria-label="NEXT STOP"
      style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, opacity }}
    >
      {chrome}
      <p className="overlay-bar-text">{text}</p>
      {status !== null && <p className="overlay-bar-status">{status}</p>}
    </section>
  )
}
