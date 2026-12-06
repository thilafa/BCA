import { useEffect, useState } from 'react'
import { QuickFix, type QuickFixProps } from './QuickFix'

export interface AddContractProps {
  onClose: () => void
  /** CAPTURE SCREEN: the shell's read of the game screen (what the top band's SCAN did); the shell closes this after */
  onCapture: () => void
  /** a capture is running: CAPTURE SCREEN shows READING… */
  capturing: boolean
  /** the PC that reads the screen is reachable: CAPTURE SCREEN is off while it is not (as SCAN was) */
  connected: boolean
  /** the route-change notice of the NEW CONTRACT form's apply */
  track: QuickFixProps['track']
}

/**
 * + CONTRACT (spec §7a): a small modal chooser with CAPTURE SCREEN and ENTER BY HAND. ENTER BY HAND puts today's NEW
 * CONTRACT form in its place. Esc, the backdrop and × close the chooser; the menu leaves its Esc alone (aria-modal).
 */
export function AddContract({ onClose, onCapture, capturing, connected, track }: AddContractProps): React.JSX.Element {
  const [byHand, setByHand] = useState(false)
  useEffect(() => {
    if (byHand) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [byHand, onClose])
  if (byHand) return <QuickFix contractId="new" track={track} onClose={onClose} />
  return (
    <div
      className="add-contract-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="add-contract panel" role="dialog" aria-modal="true" aria-label="Add a contract">
        <div className="add-contract-head">
          <h2>+ CONTRACT</h2>
          <button type="button" className="touch-target" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="add-contract-choices">
          <button type="button" className="primary" disabled={capturing || !connected} onClick={onCapture}>
            {capturing ? 'READING…' : 'CAPTURE SCREEN'}
          </button>
          <button type="button" disabled={capturing} onClick={() => setByHand(true)}>
            ENTER BY HAND
          </button>
        </div>
      </div>
    </div>
  )
}
