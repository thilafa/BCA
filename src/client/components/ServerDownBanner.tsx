import { useEffect, useState } from 'react'
import type { SocketRefusal } from '../connection'

/** how long the link must stay lost before the screen says so: a page load or a short blip shows nothing */
export const SERVER_DOWN_GRACE_MS = 1500

/** true once the link to BCA stayed lost for SERVER_DOWN_GRACE_MS; false again the moment it is back */
export function useServerDown(connected: boolean): boolean {
  const [down, setDown] = useState(false)
  useEffect(() => {
    if (connected) {
      setDown(false)
      return
    }
    const timer = setTimeout(() => setDown(true), SERVER_DOWN_GRACE_MS)
    return () => clearTimeout(timer)
  }, [connected])
  return down && !connected
}

/**
 * the words: on the PC the window lost its own app; elsewhere BCA on the PC is closed (or this device is off the
 * network). A socket the server refused says why instead (CC-R6), with RELOAD: the page it serves then is the one to follow
 */
export function serverDownText(local: boolean, refused: SocketRefusal | null = null): { title: string; note: string; reload: boolean } {
  if (refused === 'unpaired')
    return { title: 'THIS DEVICE IS NOT PAIRED — PAIR IT AGAIN', note: 'RELOAD TO OPEN THE PAIRING PAGE · THE CODE IS IN SETTINGS › SECOND SCREEN ON THE PC', reload: true }
  if (refused === 'https') return { title: 'OPEN BCA OVER HTTPS — FOLLOW THE ENTRY PAGE', note: 'RELOAD TO OPEN THE ENTRY PAGE', reload: true }
  if (refused === 'forbidden') return { title: 'BCA REFUSED THIS ADDRESS — OPEN THE ADDRESS IN SETTINGS › SECOND SCREEN', note: 'RELOAD AFTER OPENING IT THERE', reload: true }
  return local
    ? { title: 'LOST CONNECTION TO BCA — RECONNECTING…', note: 'ACTIONS WAIT UNTIL IT IS BACK', reload: false }
    : { title: 'BCA IS NOT RUNNING ON THE PC — OPEN BCA THERE', note: "RECONNECTING BY ITSELF · OR CHECK THIS DEVICE'S NETWORK", reload: false }
}

/**
 * Persistent status (CC §4, CC-R5/R6): shown while the screen has no link to BCA; it goes by itself when the link is
 * back, so it has no dismiss (a refused socket gets RELOAD). The shell makes the screen inert meanwhile, so no action
 * fails silently.
 */
export function ServerDownBanner({ local, refused = null, onReload = () => location.reload() }: { local: boolean; refused?: SocketRefusal | null; onReload?: () => void }): React.JSX.Element {
  const { title, note, reload } = serverDownText(local, refused)
  return (
    <div className="banner red server-down" role="alert" aria-label="BCA not reachable">
      <span>
        {title}
        <small className="read-chain mono">{note}</small>
      </span>
      {reload && (
        <button type="button" className="touch-target primary" onClick={onReload}>
          RELOAD
        </button>
      )}
    </div>
  )
}
