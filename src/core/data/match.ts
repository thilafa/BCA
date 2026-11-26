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

// look-alikes; same-group swaps cost less
const CONFUSABLE_GROUPS = ['il1|', 'o0', 's5']
const confusableGroup = new Map<string, number>()
CONFUSABLE_GROUPS.forEach((g, i) => {
  for (const ch of g) confusableGroup.set(ch, i)
})
function subCost(a: number, b: number): number {
  if (a === b) return 0
  const ga = confusableGroup.get(String.fromCharCode(a))
  const gb = confusableGroup.get(String.fromCharCode(b))
  return ga !== undefined && ga === gb ? 0.4 : 1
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
  let score = 1 - dist / longest

  // tiny fragments don't count ("lon" is in "Long Forest")
  if (Math.min(na.length, nb.length) >= 4 && (na.includes(nb) || nb.includes(na))) {
    score = Math.max(score, 0.85)
  }
  return score
}

/**
 * Match raw log/reader text to a known location by name, id or alias.
 * An exact (normalized) match scores 1; otherwise the best similarity >= 0.85.
 * Ties resolve to the earliest location in list order.
 */
export function matchLocation(raw: string, locations: Location[]): { id: string; score: number } | null {
  if (!normalize(raw)) return null
  let best: { id: string; score: number } | null = null
  for (const loc of locations) {
    for (const candidate of [loc.name, loc.id, ...loc.aliases]) {
      const score = similarity(raw, candidate)
      if (score >= ACCEPT_THRESHOLD && (!best || score > best.score)) best = { id: loc.id, score }
    }
  }
  return best
}
