import { useEffect, useState } from 'react'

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

/** the words: on the PC the window lost its own app; elsewhere BCA on the PC is closed (or this device is off the network) */
export function serverDownText(local: boolean): { title: string; note: string } {
  return local
    ? { title: 'LOST CONNECTION TO BCA — RECONNECTING…', note: 'ACTIONS WAIT UNTIL IT IS BACK' }
    : { title: 'BCA IS NOT RUNNING ON THE PC — OPEN BCA THERE', note: "RECONNECTING BY ITSELF · OR CHECK THIS DEVICE'S NETWORK" }
}

/**
 * Persistent status (CC §4): shown while the screen has no link to BCA; it goes by itself when the link is back, so
 * it has no dismiss. The shell makes the screen inert meanwhile, so no action fails silently.
 */
export function ServerDownBanner({ local }: { local: boolean }): React.JSX.Element {
  const { title, note } = serverDownText(local)
  return (
    <div className="banner red server-down" role="alert" aria-label="BCA not reachable">
      <span>
        {title}
        <small className="read-chain mono">{note}</small>
      </span>
    </div>
  )
}
