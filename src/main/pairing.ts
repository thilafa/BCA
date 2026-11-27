import * as crypto from 'node:crypto'
import { isValidCode } from './settings'

/** Wrong codes one address may send per PER_ADDRESS_WINDOW_MS; the next try is refused unchecked. */
export const PER_ADDRESS_WRONG_MAX = 5
export const PER_ADDRESS_WINDOW_MS = 60_000
/** Wrong codes from all addresses together per GLOBAL_WINDOW_MS; the last one rotates the code. */
export const GLOBAL_WRONG_MAX = 20
export const GLOBAL_WINDOW_MS = 10 * 60_000
/** after that rotation every address is refused for this long, so changing address cannot raise the rate */
export const GLOBAL_COOLDOWN_MS = 5 * 60_000
/** addresses remembered at most; past it, addresses with no recent wrong code are forgotten */
const MAX_ADDRESSES = 256

/**
 * Whether what a device sent is the pairing code, in constant time. Spaces are ignored (the PC shows `482 913`);
 * anything that is not six digits, or a missing code, never matches.
 */
export function codesEqual(submitted: string, code: string): boolean {
  const typed = submitted.replace(/\s+/g, '')
  if (!isValidCode(code) || !isValidCode(typed)) return false
  return crypto.timingSafeEqual(Buffer.from(typed), Buffer.from(code))
}

export type PairResult = 'paired' | 'wrong' | 'limited'

export interface PairingGuard {
  /** Checks a code from `address` against the current `code`, counting it when wrong. */
  check(address: string, submitted: string, code: string): PairResult
  /** when the global cooldown ends (ms, the guard's clock); null when none is running */
  cooldownUntil(): number | null
}

/** The same IPv4 address, whether the socket reports it plain or IPv4-mapped. */
const addressKey = (address: string): string => (address.startsWith('::ffff:') ? address.slice(7) : address)

/**
 * Attempt limits for the pairing code: an address that sent PER_ADDRESS_WRONG_MAX wrong codes in the last minute is
 * refused (without checking) until the oldest of them is a minute old; GLOBAL_WRONG_MAX wrong codes in ten minutes
 * from any addresses call `onLockout(cooldown end)`, which rotates the code, and then every address is refused
 * (unchecked, uncounted) for GLOBAL_COOLDOWN_MS; the global count starts again.
 */
export function createPairingGuard(opts: { onLockout: (cooldownUntil: number) => void; now?: () => number }): PairingGuard {
  const now = opts.now ?? Date.now
  const byAddress = new Map<string, number[]>()
  let global: number[] = []
  let cooldownEnd: number | null = null

  const recent = (times: number[], windowMs: number, t: number): number[] => times.filter((at) => t - at < windowMs)
  const forgetIdle = (t: number): void => {
    for (const [key, times] of byAddress) {
      const kept = recent(times, PER_ADDRESS_WINDOW_MS, t)
      if (kept.length === 0) byAddress.delete(key)
      else byAddress.set(key, kept)
    }
  }

  return {
    cooldownUntil() {
      return cooldownEnd !== null && now() < cooldownEnd ? cooldownEnd : null
    },
    check(address, submitted, code) {
      const t = now()
      if (cooldownEnd !== null && t < cooldownEnd) return 'limited'
      const key = addressKey(address)
      const mine = recent(byAddress.get(key) ?? [], PER_ADDRESS_WINDOW_MS, t)
      if (mine.length >= PER_ADDRESS_WRONG_MAX) {
        byAddress.set(key, mine)
        return 'limited'
      }
      if (codesEqual(submitted, code)) {
        if (mine.length === 0) byAddress.delete(key)
        else byAddress.set(key, mine)
        return 'paired'
      }
      mine.push(t)
      byAddress.set(key, mine)
      if (byAddress.size > MAX_ADDRESSES) forgetIdle(t)
      global = recent(global, GLOBAL_WINDOW_MS, t)
      global.push(t)
      if (global.length >= GLOBAL_WRONG_MAX) {
        global = []
        cooldownEnd = t + GLOBAL_COOLDOWN_MS
        opts.onLockout(cooldownEnd)
      }
      return 'wrong'
    }
  }
}
