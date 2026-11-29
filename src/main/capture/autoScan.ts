/** how long after the "Contract Accepted" line the scan waits, so the game finishes drawing (spec 2026-11-29 §3.1) */
export const AUTO_SCAN_DELAY_MS = 400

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
 * shares it, and an accept while one reads leaves at most one more scan waiting, which starts after that read.
 */
export function createAutoScan(opts: AutoScanOptions): AutoScan {
  const delay = opts.delayMs ?? AUTO_SCAN_DELAY_MS
  let timer: ReturnType<typeof setTimeout> | null = null
  let reading = false
  let queued = false
  let disposed = false

  const schedule = (): void => {
    timer = setTimeout(fire, delay)
  }

  function fire(): void {
    timer = null
    if (disposed || !opts.enabled() || !opts.hasCrop()) return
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
