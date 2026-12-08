import { useRef, useState } from 'react'
import { CONFIRMATION_BANNER_MS, ERROR_BANNER_MS, useAutoHide } from './banners'
import { messageOf } from './manifest/manifestModel'

/** how long the notice of an auto-added scan stays (a confirmation) */
export const AUTO_ADD_BANNER_MS = CONFIRMATION_BANNER_MS

export interface AutoAddBannerProps {
  /**
   * `loaded`: a clean freight terminal read recorded its pickups (`title` is "<n> SCU · <contract>"). `redirected`: a
   * CAPTURE on one contract read another one, and the read was applied to that one (`title`, RRF-R1)
   */
  kind: 'added' | 'updated' | 'loaded' | 'redirected'
  title: string
  /** opens the contract detail panel */
  onOpen: () => void
  /**
   * reverts exactly this apply (by its read id); absent when it can no longer be (anything else was done
   * since, on any client) or when another client applied the read
   */
  onUndo?: () => Promise<void>
  onDismiss: () => void
}

const KINDS: Record<AutoAddBannerProps['kind'], { label: string; word: string }> = {
  added: { label: 'Contract added', word: 'ADDED' },
  updated: { label: 'Contract updated', word: 'UPDATED' },
  loaded: { label: 'Freight loaded', word: 'LOADED' },
  redirected: { label: 'Read applied to another contract', word: 'READ WAS FOR' }
}

/**
 * A clean scan applied without review: a short neutral notice that goes away on its own (✕ closes it sooner); a
 * refused UNDO is an error, which stays longer and has DISMISS.
 */
export function AutoAddBanner({ kind, title, onOpen, onUndo, onDismiss }: AutoAddBannerProps): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const dismiss = useRef(onDismiss)
  dismiss.current = onDismiss
  useAutoHide(true, refused === null ? AUTO_ADD_BANNER_MS : ERROR_BANNER_MS, () => dismiss.current(), refused)

  const undo = async (): Promise<void> => {
    if (!onUndo) return
    setBusy(true)
    try {
      await onUndo()
      dismiss.current()
    } catch (e) {
      setRefused(messageOf(e))
      setBusy(false)
    }
  }
  const { label, word } = KINDS[kind]
  return (
    <div className="banner notice" role="status" aria-label={label}>
      <span>
        {kind === 'redirected' ? `${word} ${title} — APPLIED THERE` : `${word} · ${title}`}
        {refused && <small className="read-chain mono">{refused}</small>}
      </span>
      <button type="button" className="touch-target" onClick={onOpen}>
        OPEN
      </button>
      {onUndo && refused === null && (
        <button type="button" className="touch-target" disabled={busy} onClick={() => void undo()}>
          UNDO
        </button>
      )}
      {refused ? (
        <button type="button" className="touch-target" onClick={() => dismiss.current()}>
          DISMISS
        </button>
      ) : (
        <button type="button" className="touch-target" aria-label="Dismiss notice" onClick={() => dismiss.current()}>
          ✕
        </button>
      )}
    </div>
  )
}
