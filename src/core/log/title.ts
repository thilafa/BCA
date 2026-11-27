// Adapted from SuperCargo (MIT) — src/shared/contract.ts

export interface ParsedTitle {
  rank: string
  haulType: string
  pickup: string
}

/** Strips the markup the game wraps around titles; the log appends a trailing ": ". */
export function cleanTitle(raw: string): string {
  return raw
    .replace(/<\/?EM[^>]*>/gi, '')
    .replace(/\[BP\]\*?/gi, '')
    .replace(/\[[\d\s,/–-]*(?:rep|xp)\s*\]/gi, '') // "[50 rep]", "[200–4,000 Rep]", "[50–4,000 XP]"
    .replace(/\s{2,}/g, ' ')
    .replace(/[\s:]+$/, '')
    .trim()
}

export function hasBlueprintMarker(raw: string): boolean {
  return /\[BP\]/i.test(raw)
}

// the tier can be anywhere in the title, so scan all of it
const RANKS = ['Trainee', 'Rookie', 'Junior', 'Experienced', 'Senior', 'Expert', 'Master']
const RANK_RE = new RegExp(`\\b(${RANKS.join('|')})\\b`, 'i')

function rankFromTitle(title: string, firstSegment: string): string {
  const m = RANK_RE.exec(title)
  if (m) return RANKS.find((r) => r.toLowerCase() === m[1].toLowerCase()) ?? m[1]
  // a multi-word segment is not a rank
  return /\s/.test(firstSegment) ? '' : firstSegment
}

export function parseContractTitle(raw: string): ParsedTitle {
  const title = cleanTitle(raw)
  const parts = title
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean)

  const rank = rankFromTitle(title, parts[0] ?? '')
  const haulType = parts[1] ?? ''
  let pickup = ''

  // only trust a pickup the title spells out
  const third = parts[2] ?? ''
  const stripTail = (s: string): string => s.replace(/\[.*$/, '').trim()
  if (/>/.test(parts[0] ?? '') && !/,/.test(parts[0].split('>')[0])) {
    // newer titles lead with "<pickup> > <destination>"; several pickups are ambiguous, so leave those empty
    pickup = stripTail(parts[0].split('>')[0])
  } else if (/>/.test(third)) {
    pickup = stripTail(third.split('>')[0])
  } else if (/^from\s+/i.test(third)) {
    pickup = stripTail(third.replace(/^from\s+/i, ''))
  }

  return { rank, haulType, pickup }
}

/** Event generators never say "haul", so the generator or template name decides when present. */
export function isHaulingContract(generator: string, contractName: string, title: string): boolean {
  if (generator || contractName) return /haul/i.test(generator) || /haul/i.test(contractName)
  return /haul/i.test(title)
}
