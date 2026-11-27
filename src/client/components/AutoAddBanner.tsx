import { useEffect, useRef, useState } from 'react'
import { messageOf } from './manifest/manifestModel'

/** how long the notice of an auto-added scan stays */
export const AUTO_ADD_BANNER_MS = 8000

export interface AutoAddBannerProps {
  kind: 'added' | 'updated'
  title: string
  /** opens the contract detail panel */
  onOpen: () => void
  /** one UNDO entry reverts the whole apply */
  onUndo: () => Promise<void>
  onDismiss: () => void
}

/** A clean scan applied without review: a short neutral notice that goes away on its own, unless an UNDO failed. */
export function AutoAddBanner({ kind, title, onOpen, onUndo, onDismiss }: AutoAddBannerProps): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const dismiss = useRef(onDismiss)
  dismiss.current = onDismiss
  useEffect(() => {
    if (error !== null) return
    const timer = setTimeout(() => dismiss.current(), AUTO_ADD_BANNER_MS)
    return () => clearTimeout(timer)
  }, [error])

  const undo = async (): Promise<void> => {
    setBusy(true)
    try {
      await onUndo()
      dismiss.current()
    } catch (e) {
      setError(messageOf(e))
      setBusy(false)
    }
  }
  return (
    <div className="banner notice" role="status" aria-label="Contract added">
      <span>
        {kind === 'added' ? 'ADDED' : 'UPDATED'} · {title}
        {error && <small className="read-chain mono amber">{error}</small>}
      </span>
      <button type="button" className="touch-target" onClick={onOpen}>
        OPEN
      </button>
      <button type="button" className="touch-target" disabled={busy} onClick={() => void undo()}>
        UNDO
      </button>
      {error && (
        <button type="button" className="touch-target" onClick={() => dismiss.current()}>
          DISMISS
        </button>
      )}
    </div>
  )
}
