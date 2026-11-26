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

/**
 * Match raw log/reader text to a known location by name, id or alias.
 * An exact (normalized) match scores 1 (ties keep list order). Otherwise the best
 * similarity >= 0.85 wins, provided digit sequences are identical and it beats the
 * best other location by at least 0.05; doubtful input returns null.
 */
export function matchLocation(raw: string, locations: Location[]): { id: string; score: number } | null {
  const input = normalize(raw)
  if (!input) return null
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
