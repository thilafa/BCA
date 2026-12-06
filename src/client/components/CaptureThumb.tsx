import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CAPTURE_NOT_KEPT } from '@shared/protocol'

/** the PC's authenticated route for a read's stored capture (404 when it was not kept) */
export const captureUrl = (readId: string): string => `/captures/${encodeURIComponent(readId)}.png`

/**
 * The full-size capture in an in-app dialog (never a new window, LCC-R7), over the page like the notices modal;
 * CLOSE, Escape and a click on the backdrop close it.
 */
function CaptureDialog({ src, onClose, onLost }: { src: string; onClose: () => void; onLost: () => void }): React.JSX.Element {
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => closeRef.current?.focus(), [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  return createPortal(
    <div
      className="notices-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="notices-dialog" role="dialog" aria-modal="true" aria-label="CAPTURE">
        <div className="notices-head">
          <h2 className="label">CAPTURE</h2>
          <button ref={closeRef} type="button" className="touch-target primary notices-close" onClick={onClose}>
            CLOSE
          </button>
        </div>
        <div className="notices-body">
          <img className="capture-full" src={src} alt="Capture" onError={onLost} />
        </div>
      </div>
    </div>,
    document.body
  )
}

/**
 * A read's capture: a thumbnail with VIEW (the full-size image). A capture that was pruned or never stored (the route
 * answers 404) says CAPTURE NOT KEPT, with no image element left behind (no broken image icon).
 */
export function CaptureThumb({ readId, size = 'small' }: { readId: string; size?: 'small' | 'group' }): React.JSX.Element {
  // the read whose capture failed to load: a new read id tries its own
  const [lostId, setLostId] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const src = captureUrl(readId)
  if (lostId === readId) return <span className={`label capture-thumb capture-thumb-${size}`}>{CAPTURE_NOT_KEPT}</span>
  const lost = (): void => {
    setOpen(false)
    setLostId(readId)
  }
  return (
    <span className={`capture-thumb capture-thumb-${size}`}>
      <img src={src} alt="Capture" onError={lost} />
      <button type="button" className="touch-target" onClick={() => setOpen(true)}>
        VIEW
      </button>
      {open && <CaptureDialog src={src} onClose={() => setOpen(false)} onLost={lost} />}
    </span>
  )
}
