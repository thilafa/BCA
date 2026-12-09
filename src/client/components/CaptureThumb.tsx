import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CAPTURE_NOT_KEPT } from '@shared/protocol'
import { trapTab, useModalFocus } from '../nav/modalFocus'

/** the PC's authenticated route for a read's stored capture (404 when it was not kept) */
export const captureUrl = (readId: string): string => `/captures/${encodeURIComponent(readId)}.png`

/**
 * The full-size capture in an in-app dialog (never a new window, LCC-R7), over the page like the notices modal;
 * CLOSE, Escape and a click on the backdrop close it.
 */
function CaptureDialog({ src, onClose, onLost }: { src: string; onClose: () => void; onLost: () => void }): React.JSX.Element {
  const closeRef = useRef<HTMLButtonElement>(null)
  // focus on CLOSE while open, back to VIEW after; Tab stays inside (trapTab)
  useModalFocus(true, { initial: () => closeRef.current })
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
      <div className="notices-dialog" role="dialog" aria-modal="true" aria-label="CAPTURE" onKeyDown={trapTab}>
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
 * answers 404) says CAPTURE NOT KEPT, with no image element left behind (no broken image icon). A caption and children
 * (the contract drawer's READ group: REPORT READ) sit beside the image with VIEW, and go with it when it fails.
 */
export function CaptureThumb({ readId, size = 'small', caption, children }: { readId: string; size?: 'small' | 'group'; caption?: string; children?: ReactNode }): React.JSX.Element {
  // the read whose capture failed to load: a new read id tries its own
  const [lostId, setLostId] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const src = captureUrl(readId)
  if (lostId === readId) return <span className={`label capture-thumb capture-thumb-${size}`}>{CAPTURE_NOT_KEPT}</span>
  const lost = (): void => {
    setOpen(false)
    setLostId(readId)
  }
  const view = (
    <button type="button" className="touch-target" onClick={() => setOpen(true)}>
      VIEW
    </button>
  )
  return (
    <span className={`capture-thumb capture-thumb-${size}`}>
      <img src={src} alt="Capture" onError={lost} />
      {caption === undefined && children === undefined ? (
        view
      ) : (
        <span className="capture-thumb-side">
          {caption !== undefined && <span className="label">{caption}</span>}
          <span className="capture-thumb-actions">
            {view}
            {children}
          </span>
        </span>
      )}
      {open && <CaptureDialog src={src} onClose={() => setOpen(false)} onLost={lost} />}
    </span>
  )
}
