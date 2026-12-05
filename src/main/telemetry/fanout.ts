// Per-client pacing of telemetry frames: a discrete change goes out at once, everything else at most once per interval.
import type { HudFrame } from '../../shared/telemetry'
import { discreteSignature } from '../../core/flight/hudModel'

export interface FanoutOptions {
  send(frame: HudFrame | null): void
  /** the shortest time between two sends of a frame with no discrete change; default 100 */
  intervalMs?: number
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

export interface Fanout {
  push(frame: HudFrame | null): void
  /** drops the pending frame; later pushes do nothing */
  dispose(): void
}

export function createFanout(opts: FanoutOptions): Fanout {
  const interval = opts.intervalMs ?? 100
  const now = opts.now ?? Date.now
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  let lastSentAt: number | null = null
  let lastSignature: string | null = null
  let lastWasNull = false
  let pending: HudFrame | null = null
  let timer: unknown = null
  let disposed = false

  function cancelTimer(): void {
    if (timer !== null) clearTimer(timer)
    timer = null
    pending = null
  }
  function emit(frame: HudFrame | null): void {
    cancelTimer()
    lastSentAt = now()
    lastSignature = discreteSignature(frame)
    lastWasNull = frame === null
    opts.send(frame)
  }

  return {
    push(frame) {
      if (disposed) return
      if (frame === null && lastWasNull) {
        cancelTimer()
        return
      }
      if (frame === null || lastSentAt === null || discreteSignature(frame) !== lastSignature) return emit(frame)
      const wait = interval - (now() - lastSentAt)
      if (wait <= 0) return emit(frame)
      pending = frame
      if (timer === null) {
        timer = setTimer(() => {
          timer = null
          const p = pending
          pending = null
          if (p && !disposed) emit(p)
        }, wait)
      }
    },
    dispose() {
      disposed = true
      cancelTimer()
    }
  }
}
