import type { AppState } from './types'

/** The mark of a commodity the map does not have (an empty name, a box the hold view does not know). */
export const UNKNOWN_MARK = '??'

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const DIGITS = '23456789'

/** What makes two names one commodity: trimmed, compared case-insensitively. The key of the code map. */
export const commodityKey = (commodity: string): string => commodity.trim().toLowerCase()

const lettersOf = (text: string): string => text.toUpperCase().replace(/[^A-Z]/g, '')

/**
 * The marks to try for a name, best first: the initials of its first two words (one word: its first two letters),
 * its first letter with each later letter, then with a digit 2…9. Only A–Z letters count; a word is a run of
 * letters and digits with at least one letter in it.
 */
function candidates(name: string): string[] {
  const words = name
    .split(/[^\p{L}\p{N}]+/u)
    .map(lettersOf)
    .filter((w) => w !== '')
  const letters = lettersOf(name)
  const first = letters[0]
  if (first === undefined) return []
  const out: string[] = []
  if (words.length >= 2) out.push(words[0]![0]! + words[1]![0]!)
  else if (letters.length >= 2) out.push(letters.slice(0, 2))
  for (const later of letters.slice(1)) out.push(first + later)
  for (const digit of DIGITS) out.push(first + digit)
  return out
}

/** Any pair AA…ZZ not taken yet: keeps the marks unique past everything a name offers. */
function freePair(taken: ReadonlySet<string>): string | undefined {
  for (const a of LETTERS) for (const b of LETTERS) if (!taken.has(a + b)) return a + b
  return undefined
}

/**
 * commodity name -> its 2-character mark, for every commodity of the contracts in `state.contracts`, whatever their
 * status (a finished contract stays there until ARCHIVE RUN, so a mark never changes because a contract ended).
 * Keyed by `commodityKey`; read it with `codeOf`. Marks are handed out first come, first served: contracts by
 * `acceptedAt` (then id), objectives in their own order, so a contract accepted later never changes a mark already
 * on screen. Upper case, unique, the same for the same contracts; an empty name gets none (`??`).
 */
export function commodityCodes(state: Pick<AppState, 'contracts'>): ReadonlyMap<string, string> {
  const contracts = Object.values(state.contracts).sort((a, b) => (a.acceptedAt < b.acceptedAt ? -1 : a.acceptedAt > b.acceptedAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const codes = new Map<string, string>()
  const taken = new Set<string>()
  for (const contract of contracts) {
    for (const objective of contract.objectives) {
      const key = commodityKey(objective.commodity)
      if (key === '' || codes.has(key)) continue
      const code = candidates(objective.commodity).find((c) => !taken.has(c)) ?? freePair(taken)
      // every pair taken (hundreds of commodities in one run): the name reads as unknown
      if (code === undefined) continue
      codes.set(key, code)
      taken.add(code)
    }
  }
  return codes
}

/** The mark of one commodity; `??` for a name the map does not have. */
export function codeOf(codes: ReadonlyMap<string, string>, commodity: string): string {
  return codes.get(commodityKey(commodity)) ?? UNKNOWN_MARK
}
