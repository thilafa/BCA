// A freight terminal header to the active contracts (Polish 2 §4.2, fix round 1 I4): the terminal shows the full
// contract title, tilted and split over two lines, so it is matched by words, each allowed a small misread. Both
// ways: every place word of the contract must be in the header, and every place word of the header in the
// contract, so a contract missing from BCA never takes the cargo of a similar one. The rank must agree.
import { normalize, similarity } from '../../data/match'
import type { AppState } from '../../model/types'
import { PLACEHOLDER_LOCATION } from '../normalize'

const RANKS = ['trainee', 'rookie', 'junior', 'member', 'experienced', 'senior', 'expert', 'master']
/** words a title carries that never tell two routes apart: the rank, the size tag, the rep tag */
const NOISE = new Set([...RANKS, 'rep', 'l', 'm', 's', 'xs', 'xl'])
/** the game's location placeholder, as one word */
const PLACEHOLDER_WORDS = ['locationname', 'locationaddress']
const PLACEHOLDER_TOKEN = '<placeholder>'
/** a header word this close to a place-name word is that place word */
const PLACE_SIMILARITY = 0.85
/** two words this close are one word misread */
const WORD_SIMILARITY = 0.75
/** a header word this close to a rank is that rank (OCR's "SEENIOR", "SENOR") */
const RANK_SIMILARITY = 0.8

/** A title's words: normalized, numbers dropped; the placeholder and the Nyx Gateway are one word. */
export function titleWords(title: string): string[] {
  const text = normalize(title)
    .replace(/\blocation ?\d* ?(?:name|address)\b/g, 'locationname')
    .replace(new RegExp(`\\b${normalize(PLACEHOLDER_LOCATION)}\\b`, 'g'), PLACEHOLDER_TOKEN)
    .replace(/\bnyx gateway\b/g, PLACEHOLDER_TOKEN)
  const words = text.split(/\s+/).flatMap((w) => {
    if (w === '' || /^\d+$/.test(w)) return []
    if (w === PLACEHOLDER_TOKEN) return [w]
    // OCR's "LECATIONNAME" is the placeholder too
    if (w.length >= 8 && PLACEHOLDER_WORDS.some((p) => similarity(w, p) >= 0.8)) return [PLACEHOLDER_TOKEN]
    return [w]
  })
  return [...new Set(words)]
}

/** `short` is `long` with letters dropped (OCR's "STARHT" for STARLIGHT). */
const isSubsequence = (short: string, long: string): boolean => {
  let i = 0
  for (const c of long) if (c === short[i]) i++
  return i === short.length
}

/**
 * Two words are one when equal, close (3+ letters), one holds the other (4+ letters: OCR glues and cuts words), or
 * the shorter (5+ letters, at least 60 % of the longer) is the longer with letters dropped.
 */
const sameWord = (a: string, b: string): boolean => {
  if (a === b) return true
  if (a === PLACEHOLDER_TOKEN || b === PLACEHOLDER_TOKEN) return false
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (short.length >= 3 && similarity(a, b) >= WORD_SIMILARITY) return true
  if (short.length >= 4 && long.includes(short)) return true
  return short.length >= 5 && short.length >= 0.6 * long.length && isSubsequence(short, long)
}

const rankOf = (words: readonly string[]): string | null => {
  for (const w of words) {
    const rank = RANKS.find((r) => w === r || (w.length >= 4 && similarity(w, r) >= RANK_SIMILARITY))
    if (rank) return rank
  }
  return null
}

/** The words of the place names (the reference locations), for telling a title's place words from the rest. */
export function placeVocabulary(places: readonly string[]): Set<string> {
  const words = new Set<string>([PLACEHOLDER_TOKEN])
  for (const name of places) for (const w of titleWords(name)) if (w.length >= 3 && !NOISE.has(w)) words.add(w)
  return words
}

const isPlaceWord = (w: string, vocabulary: Set<string>, loose: boolean): boolean =>
  vocabulary.has(w) || (loose && w.length >= 4 && [...vocabulary].some((v) => v.length >= 4 && similarity(w, v) >= PLACE_SIMILARITY))

/**
 * Whether a header (as read) is a contract's title: every place word of the contract is in the header, every
 * place word read in the header is in the contract (OCR junk that names no place is ignored), and the ranks agree
 * when both show one.
 */
export function headerIsTitle(header: string, title: string, vocabulary: Set<string>): boolean {
  const read = titleWords(header).filter((w) => !NOISE.has(w))
  const own = titleWords(title).filter((w) => !NOISE.has(w))
  const ownPlaces = own.filter((w) => isPlaceWord(w, vocabulary, false))
  // a title naming no known place (a scanned or typed one) is matched on all its words
  const needed = ownPlaces.length > 0 ? ownPlaces : own
  if (needed.length === 0 || !needed.every((w) => read.some((h) => sameWord(h, w)))) return false
  const readPlaces = read.filter((w) => rankOf([w]) === null && isPlaceWord(w, vocabulary, true))
  if (!readPlaces.every((h) => own.some((w) => sameWord(h, w)))) return false
  const a = rankOf(titleWords(header))
  const b = rankOf(titleWords(title))
  return a === null || b === null || a === b
}

/**
 * The header's words (3+ letters, not the rep tag or size tag) that are no word of the contract's title: words
 * headerIsTitle lets pass because they name no known place, such as an unlisted stop or OCR junk. A matched header
 * with any is shown for the owner to check, never applied on its own. Upper case, in reading order.
 */
export function extraWords(header: string, title: string): string[] {
  const own = titleWords(title)
  return titleWords(header).filter((w) => w.length >= 3 && w !== 'rep' && !own.some((o) => sameWord(w, o)) && rankOf([w]) === null).map((w) => w.toUpperCase())
}

/**
 * The active contracts a header may be (see headerIsTitle): one is the match, several are for the owner to pick
 * from, none means the contract is not in BCA. `places` are the reference location names.
 */
export function matchFreightHeader(title: string | null, state: AppState, places: readonly string[], vocabulary = placeVocabulary(places)): string[] {
  if (title === null) return []
  return Object.values(state.contracts)
    .filter((c) => c.status === 'active' && headerIsTitle(title, c.title, vocabulary))
    .map((c) => c.id)
    .sort()
}
