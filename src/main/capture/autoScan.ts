/** how long after the "Contract Accepted" line the scan waits, so the game finishes drawing (spec 2026-11-29 §3.1) */
export const AUTO_SCAN_DELAY_MS = 400
/**
 * a scan that cannot start this soon after its own accept is dropped (a stalled event loop): by then the game may show
 * an offer the player is only browsing, and AUTO-ADD CLEAN SCANS would add it as a contract they never accepted
 */
export const AUTO_SCAN_MAX_AGE_MS = 1500

export interface AutoScanOptions {
  /** AUTO-SCAN ON CONTRACT ACCEPT is on */
  enabled: () => boolean
  /** a contract crop is set; without one an auto-scan does nothing (no read, no error banner, no sound) */
  hasCrop: () => boolean
  /** the hotkey's read (server.requestRead): captures the screen and reads it */
  read: () => Promise<unknown>
  delayMs?: number
}

export interface AutoScan {
  /** a live log line accepted a hauling contract */
  accepted(): void
  dispose(): void
}

/**
 * Scans the contract screen after a hauling contract is accepted. Every accept schedules its own scan, AUTO_SCAN_DELAY_MS
 * later, without waiting on earlier ones (the read queue captures at once). A scan whose timer fires more than
 * AUTO_SCAN_MAX_AGE_MS after its own accept is dropped.
 */
export function createAutoScan(opts: AutoScanOptions): AutoScan {
  const delay = opts.delayMs ?? AUTO_SCAN_DELAY_MS
  const timers = new Set<ReturnType<typeof setTimeout>>()
  let disposed = false

  return {
    accepted() {
      if (disposed) return
      const acceptedAt = Date.now()
      const timer = setTimeout(() => {
        timers.delete(timer)
        if (disposed || !opts.enabled() || !opts.hasCrop()) return
        if (Date.now() - acceptedAt > AUTO_SCAN_MAX_AGE_MS) return
        void opts.read().catch(() => undefined)
      }, delay)
      timers.add(timer)
    },
    dispose() {
      disposed = true
      for (const t of timers) clearTimeout(t)
      timers.clear()
    }
  }
}
