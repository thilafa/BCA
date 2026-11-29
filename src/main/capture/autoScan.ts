/** how long after the "Contract Accepted" line the scan waits, so the game finishes drawing (spec 2026-11-29 §3.1) */
export const AUTO_SCAN_DELAY_MS = 400
/**
 * a scan that cannot start this soon after the latest accept is dropped: by then the game may show an offer the
 * player is only browsing, and AUTO-ADD CLEAN SCANS would add it as a contract they never accepted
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
 * Scans the contract screen after a hauling contract is accepted. Scans are serialized: an accept while one waits
 * shares it, and an accept while one reads leaves at most one more scan waiting, which starts after that read, and
 * only while the latest accept is at most AUTO_SCAN_MAX_AGE_MS old (a quick OCR read, not an AI one).
 */
export function createAutoScan(opts: AutoScanOptions): AutoScan {
  const delay = opts.delayMs ?? AUTO_SCAN_DELAY_MS
  let timer: ReturnType<typeof setTimeout> | null = null
  let reading = false
  let queued = false
  let disposed = false
  let lastAcceptMs = 0

  const schedule = (): void => {
    timer = setTimeout(fire, delay)
  }

  function fire(): void {
    timer = null
    if (disposed || !opts.enabled() || !opts.hasCrop()) return
    if (Date.now() - lastAcceptMs > AUTO_SCAN_MAX_AGE_MS) return
    reading = true
    void opts
      .read()
      .catch(() => undefined)
      .finally(() => {
        reading = false
        if (queued && !disposed) {
          queued = false
          schedule()
        }
      })
  }

  return {
    accepted() {
      lastAcceptMs = Date.now()
      if (disposed || timer !== null) return
      if (reading) queued = true
      else schedule()
    },
    dispose() {
      disposed = true
      queued = false
      if (timer !== null) clearTimeout(timer)
      timer = null
    }
  }
}
