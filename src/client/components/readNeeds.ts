import type { ReadFields } from '@core/reader/types'

const TOP: Record<string, string> = { title: 'TITLE', reward: 'REWARD', maxBoxSize: 'MAX BOX SIZE', objectives: 'OBJECTIVES' }
const OBJECTIVE: Record<string, string> = { commodity: 'COMMODITY', scuTotal: 'SCU', pickup: 'PICKUP', pickups: 'PICKUP', destination: 'DESTINATION' }

/** one uncertain path in plain words; null for a path the banner does not name */
function needOf(path: string): string | null {
  if (TOP[path]) return TOP[path]
  // objectives.<i>.<field>, or objectives.<i>.pickups.<j>.<location|scu>: a pickup leg is the objective's pickup,
  // and a leg's amount its pickup SCU
  const m = /^objectives\.(\d+)\.(\w+)(?:\.\d+\.(\w+))?/.exec(path)
  const field = m && (m[2] === 'pickups' && m[3] === 'scu' ? 'PICKUP SCU' : OBJECTIVE[m[2]!])
  return field ? `${field} OF OBJECTIVE ${Number(m[1]) + 1}` : null
}

/** What a read still needs from the owner, in plain words: each uncertain field once, in the order of `uncertain`. */
export function needsText(fields: ReadFields): string[] {
  const needs = fields.uncertain.map(needOf).filter((n): n is string => n !== null)
  return [...new Set(needs)]
}
