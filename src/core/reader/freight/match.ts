// A freight terminal header to the active contracts (Polish 2 §4.2): the terminal shows the full contract title,
// tilted and split over two lines, so it is matched by words, each allowed a small misread.
import { normalize, similarity } from '../../data/match'
import type { AppState } from '../../model/types'
import { PLACEHOLDER_LOCATION } from '../normalize'

/** words a title carries that never tell two contracts apart */
const NOISE = new Set(['trainee', 'rookie', 'junior', 'member', 'experienced', 'senior', 'expert', 'master', 'rep', 'l', 'm', 's', 'xs', 'xl'])
/** the game's location placeholder, as one word or two */
const PLACEHOLDER_WORDS = ['locationname', 'locationaddress']
const PLACEHOLDER_TOKEN = '<placeholder>'
/** a contract must have at least this share of its title words in the header… */
const MIN_COVER = 0.7
/** …and this much more than the next contract */
const MIN_LEAD = 0.15
/** words shorter than this must be read exactly */
const SHORT = 4

/** A title's words: normalized, without the rank, the rep tag and numbers; the placeholder and the Nyx Gateway are one word. */
export function titleWords(title: string): string[] {
  const text = normalize(title)
    .replace(/\blocation (?:name|address)\b/g, 'locationname')
    .replace(new RegExp(`\\b${normalize(PLACEHOLDER_LOCATION)}\\b`, 'g'), PLACEHOLDER_TOKEN)
    .replace(/\bnyx gateway\b/g, PLACEHOLDER_TOKEN)
  const words = text.split(/\s+/).flatMap((w) => {
    if (w === '' || /^\d+$/.test(w) || NOISE.has(w)) return []
    if (w === PLACEHOLDER_TOKEN) return [w]
    // OCR's "LECATIONNAME" is the placeholder too
    if (w.length >= 8 && PLACEHOLDER_WORDS.some((p) => similarity(w, p) >= 0.8)) return [PLACEHOLDER_TOKEN]
    return [w]
  })
  return [...new Set(words)]
}

const sameWord = (a: string, b: string): boolean =>
  a === b || (a !== PLACEHOLDER_TOKEN && b !== PLACEHOLDER_TOKEN && Math.min(a.length, b.length) >= SHORT && similarity(a, b) >= 0.75)

/** The share of the contract's title words found among the header's (each word or a near look-alike, or glued to a neighbour). */
export function titleCover(header: readonly string[], contract: readonly string[]): number {
  if (contract.length === 0) return 0
  const glued = header.join('')
  const found = contract.filter((w) => header.some((h) => sameWord(h, w)) || (w.length >= 6 && glued.includes(w)))
  return found.length / contract.length
}

/**
 * The active contracts a header may be: the one whose title words the header covers best, when it covers most of
 * them and clearly more than any other; several when contracts tie (the owner picks); none when no contract fits.
 */
export function matchFreightHeader(title: string | null, state: AppState): string[] {
  if (title === null) return []
  const header = titleWords(title)
  const scored = Object.values(state.contracts)
    .filter((c) => c.status === 'active')
    .map((c) => ({ id: c.id, cover: titleCover(header, titleWords(c.title)) }))
    .filter((c) => c.cover >= MIN_COVER)
    .sort((a, b) => b.cover - a.cover || a.id.localeCompare(b.id))
  if (scored.length === 0) return []
  const best = scored[0]!.cover
  return scored.filter((c) => best - c.cover < MIN_LEAD).map((c) => c.id)
}
