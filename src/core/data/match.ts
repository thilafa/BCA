// Adapted from SuperCargo (MIT) — src/shared/fuzzy.ts (normalize, similarity, bestMatch)
import type { Location } from './reference'

const ACCEPT_THRESHOLD = 0.85

export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[''`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// OCR look-alikes among letters only; digits are never folded (digit sequences must match exactly)
const CONFUSABLE_LETTERS = new Set(['i', 'l'])
function subCost(a: number, b: number): number {
  if (a === b) return 0
  const ca = String.fromCharCode(a)
  const cb = String.fromCharCode(b)
  return CONFUSABLE_LETTERS.has(ca) && CONFUSABLE_LETTERS.has(cb) ? 0.4 : 1
}

function confusableDistance(a: string, b: string): number {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length

  let prev = new Array<number>(b.length + 1)
  let curr = new Array<number>(b.length + 1)
  for (let j = 0; j <= b.length; j++) prev[j] = j

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i
    const ca = a.charCodeAt(i - 1)
    for (let j = 1; j <= b.length; j++) {
      const cost = subCost(ca, b.charCodeAt(j - 1))
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
    }
    const tmp = prev
    prev = curr
    curr = tmp
  }
  return prev[b.length]
}

export function similarity(a: string, b: string): number {
  const na = normalize(a)
  const nb = normalize(b)
  if (!na && !nb) return 1
  if (!na || !nb) return 0
  if (na === nb) return 1

  const dist = confusableDistance(na, nb)
  const longest = Math.max(na.length, nb.length)
  return 1 - dist / longest
}

const digitRuns = (n: string): string[] => n.match(/\d+/g) ?? []

function digitsCompatible(a: string, b: string): boolean {
  const da = digitRuns(a)
  const db = digitRuns(b)
  return da.length === db.length && da.every((d, i) => d === db[i])
}

const AMBIGUITY_MARGIN = 0.05

export type LocationMatch = { id: string; score: number }

/**
 * Match raw log/reader text to a known location by name, id or alias.
 * 1. An exact (normalized) match scores 1 (ties keep list order).
 * 2. Game wording ("Ruin Station above Pyro VI", "Gaslight at the L2 Lagrange of Pyro V",
 *    "the Terra Mills outpost on Cellin") is reduced to its place name, which must then match
 *    EXACTLY (see matchStructural).
 * 3. Otherwise the best similarity >= 0.85 wins, provided digit sequences are identical and it
 *    beats the best other location by at least 0.05; doubtful input returns null.
 * `hint.system` (e.g. the system of the other places of the same contract) only breaks a tie between
 * locations that share the name in step 2, such as "Stanton Gateway" in Nyx and in Pyro.
 */
export function matchLocation(raw: string, locations: Location[], hint: { system?: string | null } = {}): LocationMatch | null {
  const input = normalize(raw)
  if (!input) return null
  const exact = locations.find((l) => [l.name, l.id, ...l.aliases].some((c) => normalize(c) === input))
  if (exact) return { id: exact.id, score: 1 }
  return matchStructural(raw, locations, hint.system ?? null) ?? matchFuzzy(input, locations)
}

/**
 * The one system a contract's known places are in, as the `hint.system` for matching its other places: null
 * when none is known or they disagree. Shared by the screen reader and the log path.
 */
export function contractSystemHint(ids: Iterable<string | null | undefined>, locationById: ReadonlyMap<string, Location>): string | null {
  const systems = new Set<string>()
  for (const id of ids) {
    const system = id == null ? null : (locationById.get(id)?.system ?? null)
    if (system !== null) systems.add(system)
  }
  return systems.size === 1 ? [...systems][0]! : null
}

function matchFuzzy(input: string, locations: Location[]): LocationMatch | null {
  const scored: { id: string; score: number }[] = []
  for (const loc of locations) {
    let best = 0
    for (const candidate of [loc.name, loc.id, ...loc.aliases]) {
      const nc = normalize(candidate)
      let score = similarity(input, nc)
      if (score < 1 && !digitsCompatible(input, nc)) score = 0
      if (score > best) best = score
    }
    if (best > 0) scored.push({ id: loc.id, score: best })
  }
  let top: { id: string; score: number } | null = null
  let second = 0
  for (const c of scored) {
    if (!top || c.score > top.score) {
      if (top) second = Math.max(second, top.score)
      top = c
    } else second = Math.max(second, c.score)
  }
  if (!top || top.score < ACCEPT_THRESHOLD) return null
  if (top.score < 1 && top.score - second < AMBIGUITY_MARGIN) return null
  return top
}

// ---------------------------------------------------------------------------------------------
// structural matching of game wording

const SYSTEM_NAMES: readonly string[] = ['stanton', 'pyro', 'nyx']
/** "<name> at the L2 Lagrange of <body>" */
const LAGRANGE = /^(.+?)\s+at\s+the\s+l(\d)\s+lagrange(?:\s+point)?\s+of\s+(.+)$/i
/** "<name> at <Body>'s L2 Lagrange point" (either apostrophe; "point" optional) */
const LAGRANGE_POSSESSIVE = /^(.+?)\s+at\s+(.+?)['’]s\s+l(\d)\s+lagrange(?:\s+point)?$/i
/** "<name> above <body>" / "<name> on <body>" (the last such word: qualifiers are short) */
const ABOVE_ON = /^(.+)\s+(?:above|on)\s+(.+)$/i

interface Wording {
  /** place-name candidates, most literal first */
  names: string[]
  /** the body or system the wording places it at, e.g. "Pyro VI" */
  qualifier: string | null
}

const dropThe = (s: string): string => s.replace(/^the\s+/i, '')

/** Reduces game wording to place-name candidates and the body/system qualifier it names. */
function parseWording(raw: string): Wording {
  let name = dropThe(raw.trim())
  let qualifier: string | null = null
  let lagrange: string | null = null
  let m: RegExpExecArray | null
  let point: { name: string; body: string; n: string } | null = null
  if ((m = LAGRANGE.exec(name))) point = { name: m[1]!, body: m[3]!, n: m[2]! }
  else if ((m = LAGRANGE_POSSESSIVE.exec(name))) point = { name: m[1]!, body: m[2]!, n: m[3]! }
  if (point) {
    name = point.name
    qualifier = point.body
    // the dataset names Lagrange stations "<BODY3>-L<n> <name>" with code "<BODY3>-L<n>" (e.g. HUR-L1);
    // the Stanton bodies with Lagrange stations are HUR, CRU, ARC and MIC
    lagrange = `${qualifier.replace(/[^a-z]/gi, '').slice(0, 3).toUpperCase()}-L${point.n}`
  } else if ((m = ABOVE_ON.exec(name))) {
    name = m[1]!
    qualifier = m[2]!
  }
  // "Rayari Kaltag Research Outpost" is the dataset name; "the Gallete Farms outpost" is not
  const full = dropThe(name)
  const stripped = full.replace(/\s+outpost$/i, '')
  const bare = stripped === full ? [full] : [full, stripped]
  // a Lagrange station is accepted only by its name: the bare code would match any station there
  return { names: lagrange ? bare.flatMap((n) => [n, `${lagrange} ${n}`]) : bare, qualifier }
}

/** "Stanton Gateway (Pyro)" -> "Stanton Gateway" */
const withoutParenthetical = (name: string): string => name.replace(/\s*\([^)]*\)\s*$/, '')

function exactHits(name: string, locations: Location[]): Location[] {
  const n = normalize(name)
  if (!n) return []
  return locations.filter(
    (l) => [l.name, l.id, ...l.aliases].some((c) => normalize(c) === n) || normalize(withoutParenthetical(l.name)) === n
  )
}

/** The system a qualifier points at: the system of a body with that name, else a leading system name. */
function systemOfQualifier(qualifier: string, locations: Location[]): string | null {
  const q = normalize(qualifier)
  const systems = new Set(locations.filter((l) => l.body !== null && l.system !== null && normalize(l.body) === q).map((l) => l.system))
  if (systems.size === 1) return [...systems][0]!
  const first = q.split(' ')[0]!
  return SYSTEM_NAMES.includes(first) ? first : null
}

/**
 * Exact match of the place name inside game wording. A name shared by several locations (e.g.
 * "Stanton Gateway" in Nyx and in Pyro) only resolves when the qualifier picks exactly one, and a
 * qualifier that contradicts the only candidate's system rejects it. Still several, the hinted system
 * picks among them when it holds exactly one. Never fuzzy.
 */
function matchStructural(raw: string, locations: Location[], hintedSystem: string | null): LocationMatch | null {
  const { names, qualifier } = parseWording(raw)
  let hits: Location[] = []
  for (const name of names) {
    hits = exactHits(name, locations)
    if (hits.length > 0) break
  }
  if (qualifier !== null) {
    const system = systemOfQualifier(qualifier, locations)
    if (system !== null) hits = hits.filter((l) => l.system === null || l.system === system)
    const q = normalize(qualifier)
    const onBody = hits.filter((l) => l.body !== null && normalize(l.body) === q)
    if (hits.length > 1 && onBody.length > 0) hits = onBody
  }
  if (hits.length > 1 && hintedSystem !== null) {
    const inSystem = hits.filter((l) => l.system === hintedSystem)
    if (inSystem.length === 1) hits = inSystem
  }
  const ids = [...new Set(hits.map((l) => l.id))]
  return ids.length === 1 ? { id: ids[0]!, score: 1 } : null
}
