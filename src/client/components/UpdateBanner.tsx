import { useState } from 'react'
import { messageOf } from './manifest/manifestModel'

export interface UpdateBannerProps {
  version: string | null
  /** the PC's word on the last RESTART (UPDATE_RESTART_FAILED when BCA kept running), shown until the next one */
  statusError?: string | null
  /** given only on the PC running BCA: the restart closes the app there, so a tablet cannot ask for it */
  onRestart?: () => Promise<{ ok: boolean; error?: string }>
  onDismiss: () => void
}

/** A downloaded update waits for the owner: BCA never restarts by itself, so a run is never cut short. */
export function UpdateBanner({ version, statusError = null, onRestart, onDismiss }: UpdateBannerProps): React.JSX.Element {
  const [error, setError] = useState<string | null>(null)
  const restart = async (): Promise<void> => {
    setError(null)
    try {
      const ack = await onRestart!()
      if (!ack.ok) setError(ack.error ?? 'RESTART FAILED')
    } catch (e) {
      setError(messageOf(e))
    }
  }
  return (
    <>
      <div className="banner read-banner" role="status" aria-label="Update ready">
        <span>
          UPDATE READY — RESTART TO APPLY{version ? ` · ${version}` : ''}
          {!onRestart && <small className="read-chain mono">RESTART BCA ON THE PC TO APPLY</small>}
        </span>
        {onRestart && (
          <button type="button" className="touch-target primary" onClick={() => void restart()}>
            RESTART
          </button>
        )}
        <button type="button" className="touch-target" aria-label="DISMISS UPDATE NOTICE" onClick={onDismiss}>
          ✕
        </button>
      </div>
      {(error ?? statusError) && (
        <div className="banner red" role="alert">
          <span>{error ?? statusError}</span>
        </div>
      )}
    </>
  )
}
