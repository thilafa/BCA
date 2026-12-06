import { useEffect } from 'react'
import { PROBE_PATH } from '@shared/protocol'

export const PROBE_EVERY_MS = 60_000
const PROBE_TIMEOUT_MS = 2500

/** Whether this device trusts BCA's certificate: an HTTPS fetch of the probe endpoint succeeds (the same check the entry page makes). */
export async function probeHttps(host: string, fetchImpl: typeof fetch, timeoutMs: number = PROBE_TIMEOUT_MS): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    await fetchImpl(`https://${host}${PROBE_PATH}`, { mode: 'no-cors', cache: 'no-store', signal: controller.signal })
    return true
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

/**
 * A device that chose plain HTTP keeps checking whether its certificate works now: while on HTTP, not on this PC and with
 * LAN HTTPS on, it probes at once and every PROBE_EVERY_MS, and a success moves it to the same path and query on HTTPS.
 */
export function useHttpsUpgrade(opts: { local: boolean; httpsOn: boolean; fetchImpl?: typeof fetch; go?: (url: string) => void }): void {
  const { local, httpsOn, fetchImpl, go } = opts
  useEffect(() => {
    if (local || !httpsOn || window.location.protocol !== 'http:') return
    const doFetch = fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a))
    const move = go ?? ((url: string) => window.location.replace(url))
    let stopped = false
    const tick = (): void => {
      const { host, pathname, search } = window.location
      void probeHttps(host, doFetch).then((ok) => {
        if (ok && !stopped) move(`https://${host}${pathname}${search}`)
      })
    }
    tick()
    const id = setInterval(tick, PROBE_EVERY_MS)
    return () => {
      stopped = true
      clearInterval(id)
    }
  }, [local, httpsOn, fetchImpl, go])
}
