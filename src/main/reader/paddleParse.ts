// Adapted from SuperCargo (MIT) — src/shared/ocrParse.ts (lenient reward label, "/" look-alikes, the
// "<destination>: <done>/<total> SCU" list format, "or smaller" box size, pickups grouped by commodity)
import type { RawRead } from '../../core/reader/types'

/** One text line found by OCR: what it says, how sure the recognizer is (0..1) and where it is, in pixels. */
export interface OcrLine {
  text: string
  confidence: number
  box: { x: number; y: number; w: number; h: number }
}

interface Line {
  text: string
  confidence: number
  x: number
  y: number
  w: number
  h: number
}

interface Found {
  text: string
  confidence: number
}

const BULLET = /^[\s•·*>\-◇◆]+/
/** the objective's diamond bullet as OCR reads it: a lone 0, O, D or U before the sentence, possibly after the panel rule */
const LETTER_BULLET = /^(?:[|I!]\s+)?(?:[0ODU]\s+)?(?=(?:deliver|collect)\b)/i
/** a box holding only such a bullet */
const BULLET_BOX = /^[0OoDU◇◆•·*]$/
/** the vertical rule between the DETAILS and PRIMARY OBJECTIVES panels, as OCR reads it: a lone bar or letter */
const DIVIDER_BOX = /^[|lI!]$/
/** the mobiGlas tab bar above the contract: OFFERS · ACCEPTED (0/10) · HISTORY · BEACONS */
const TAB_BAR = /^(?:(?:offers|accepted|history|beacons)(?:\s*\(\s*\d+\s*\/\s*\d+\s*\))?\s*)+$/i
/** the reputation tag after a title, "[200-4,000 Rep]", possibly cut at the crop edge ("[200-4,000") */
const REP_TAG = /\s*\[\s*[\d,.]+\s*[-–]\s*[\d,.]+(?:\s*rep)?\s*\]?\s*$/i
/** a title that stops on a separator was cut short (e.g. "Stanton Gateway, Rat's Nest >") */
const CUT_TITLE = /[>|,\-–[]\s*$/
const REWARD_LABEL = /^rew[ae][rl][a-z]?\b\s*:?\s*/i
const MAX_BOX_LABEL = /^max(?:imum)?\.?\s*(?:container|box|crate|cargo)\s*size\b\s*:?\s*/i
const ISSUER_LABEL = /^contracted\s*by\b\s*:?\s*/i
const SECTION = /^(?:details|primary\s+objectives|secondary\s+objectives|objectives|contract\s+availability|delivery\s+locations?|pick\s*-?\s*up\s+locations?)\b/i
const DELIVER = /^deliver\s+(.+?)\s*scu\s+of\s+(.+?)\s+to\s+(.+)$/i
const COLLECT = /^collect\s+(.+?)\s+from\s+(.+)$/i
/** "<destination>: <done>/<total> SCU"; the commodity is on a line above */
const LIST_ENTRY = /^(.+?):\s*(\d+\s*\/\s*\d+)\s*scu\b/i
/** lines that are never a commodity name in the objective list */
const NOT_COMMODITY = /scu|deliver|collect|objective|reward|elevator|location/i
const OR_SMALLER = /\b(\d+)\s*scu\s+(?:in\s+size\s+)?or\s+smaller\b/i
/** a misread separator lowers the field to this confidence, so it shows amber */
const GUESSED = 0.5

const strip = (s: string): string => s.replace(BULLET, '').replace(LETTER_BULLET, '').trim()
const clean = (s: string): string =>
  s
    .replace(/\s{2,}/g, ' ')
    .replace(/[\s.,;:]+$/, '')
    .trim()

/**
 * Lines in reading order (top to bottom, then left to right). Boxes on one row that nearly touch are one
 * line split by the detector, so they are joined; the weaker confidence counts. A lone bullet box right
 * before a line that starts with a letter is dropped, so it neither hides the line's first word nor lowers
 * its confidence. A lone narrow bar is the rule between two panels: it is dropped, so it is never joined with
 * the line beside it (an objective read as "I D Deliver …" is no objective).
 */
function readingOrder(input: OcrLine[]): Line[] {
  const lines = input
    .filter((l) => l.text.trim() !== '' && !(DIVIDER_BOX.test(l.text.trim()) && l.box.w < l.box.h / 2))
    .map((l) => ({ text: l.text.trim(), confidence: l.confidence, ...l.box }))
    .sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2) || a.x - b.x)
  const rows: Line[][] = []
  for (const l of lines) {
    const row = rows[rows.length - 1]
    const ref = row?.[0]
    if (row && ref && Math.abs(l.y + l.h / 2 - (ref.y + ref.h / 2)) < Math.min(l.h, ref.h) / 2) row.push(l)
    else rows.push([l])
  }
  const out: Line[] = []
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x)
    let current = row[0]!
    for (const next of row.slice(1)) {
      const gap = next.x - (current.x + current.w)
      const touches = gap < 1.5 * Math.max(current.h, next.h)
      if (touches && BULLET_BOX.test(current.text) && current.h <= next.h && /^[a-z]/i.test(next.text)) {
        current = next
        continue
      }
      if (touches) {
        const right = Math.max(current.x + current.w, next.x + next.w)
        current = {
          text: `${current.text} ${next.text}`,
          confidence: Math.min(current.confidence, next.confidence),
          x: current.x,
          y: Math.min(current.y, next.y),
          w: right - current.x,
          h: Math.max(current.h, next.h)
        }
      } else {
        out.push(current)
        current = next
      }
    }
    out.push(current)
  }
  return out
}

const sameRow = (a: Line, b: Line): boolean => Math.abs(a.y + a.h / 2 - (b.y + b.h / 2)) < Math.min(a.h, b.h) / 2

/**
 * The line that continues lines[i] when its text wraps: the next line of the same column (its left edge near
 * that of `first`, the line the text started on) right below lines[i]; lines of other columns on the way are
 * skipped. Null when the column's next line is too far below.
 */
function nextInColumn(lines: Line[], i: number, first: Line = lines[i]!): number | null {
  const last = lines[i]!
  for (let j = i + 1; j < lines.length; j++) {
    const next = lines[j]!
    if (next.y - (last.y + last.h) > 0.8 * last.h) return null
    if (Math.abs(next.x - first.x) > 2 * first.h) continue
    return next.y >= last.y + last.h / 2 ? j : null
  }
  return null
}

/**
 * The value of a label line: the text after the label on the same line, else the nearest line to its right on
 * the same row, else the line just below it. The confidence is the lower of label and value.
 */
function labelValue(lines: Line[], i: number, label: RegExp): Found | null {
  const l = lines[i]!
  const rest = strip(l.text).replace(label, '').trim()
  if (rest !== '') return { text: rest, confidence: l.confidence }
  // another label or an objective is never a value
  const candidates = lines.filter((o) => o !== l && !isLabel(o.text) && !isObjective(o.text))
  const right = candidates.filter((o) => sameRow(o, l) && o.x > l.x + l.w).sort((a, b) => a.x - b.x)[0]
  const below = candidates.find((o) => o.y >= l.y + l.h / 2 && o.y <= l.y + 2.5 * l.h && o.x < l.x + Math.max(l.w, 2 * l.h) && o.x + o.w > l.x)
  const value = right ?? below
  return value ? { text: value.text, confidence: Math.min(l.confidence, value.confidence) } : null
}

const isLabel = (text: string): boolean => [REWARD_LABEL, MAX_BOX_LABEL, ISSUER_LABEL, SECTION].some((re) => re.test(strip(text)))
const isObjective = (text: string): boolean => /^(?:deliver|collect)\b/i.test(strip(text)) || LIST_ENTRY.test(strip(text))

/**
 * Deliver/Collect sentences with their wrapped continuation lines appended: the following lines of the
 * objectives column (see nextInColumn) that start no sentence or label.
 */
function sentences(lines: Line[]): Found[] {
  const out: Found[] = []
  for (let i = 0; i < lines.length; i++) {
    const start = lines[i]!
    if (!/^(?:deliver|collect)\b/i.test(strip(start.text))) continue
    let text = strip(start.text)
    let confidence = start.confidence
    for (let j = nextInColumn(lines, i); j !== null; j = nextInColumn(lines, j, start)) {
      const next = lines[j]!
      if (isLabel(next.text) || isObjective(next.text)) break
      text += ` ${next.text.trim()}`
      confidence = Math.min(confidence, next.confidence)
    }
    out.push({ text, confidence })
  }
  return out
}

/**
 * The title: the first line above the first label or objective that has words, is not the tab bar and does not
 * start right of the labels (UI chrome there). It is joined with the line below it in its column only when it
 * wraps: it stops on a separator ("Stanton Gateway, Rat's Nest >") or that line ends in the rep tag; any other
 * line there (a subtitle, prose) is not the title. The rep tag ends it and is dropped. A title that still ends on
 * a separator was cut short, so it is a guess.
 */
function titleOf(lines: Line[]): Found | null {
  const firstAnchor = lines.findIndex((l) => isLabel(l.text) || isObjective(l.text))
  if (firstAnchor <= 0) return null
  const labelColumn = Math.min(...lines.filter((l) => isLabel(l.text)).map((l) => l.x))
  const i = lines.slice(0, firstAnchor).findIndex((l) => /[a-z].*[a-z].*[a-z]/i.test(l.text) && !TAB_BAR.test(l.text) && l.x < labelColumn + 2 * l.h)
  if (i < 0) return null
  const first = lines[i]!
  let text = strip(first.text)
  let confidence = first.confidence
  for (let j = nextInColumn(lines, i); j !== null && !REP_TAG.test(text); j = nextInColumn(lines, j, first)) {
    const next = lines[j]!
    const more = next.text.replace(REP_TAG, '').trim()
    const wraps = CUT_TITLE.test(text) || REP_TAG.test(next.text)
    if (!wraps || more === '' || isLabel(next.text) || isObjective(next.text)) break
    text = `${text} ${next.text.trim()}`
    confidence = Math.min(confidence, next.confidence)
  }
  text = clean(text.replace(REP_TAG, ''))
  return { text, confidence: CUT_TITLE.test(text) ? Math.min(GUESSED, confidence) : confidence }
}

/**
 * The count of a Deliver sentence. Only "<done>/<total>" is read as printed. A letter O read for a zero
 * ("O/556"), a slash misread as a letter ("0I64") or as a digit after the leading 0 ("0164", "0764") is read
 * as a guess; any other count without a slash is passed on as a guess too, so it never becomes a confident total.
 */
function scuText(raw: string): { text: string; guessed: boolean } | null {
  const t = raw.replace(/\s+/g, '')
  let m = /^(\d+)\/(\d+)$/.exec(t)
  if (m) return { text: `${m[1]}/${m[2]}`, guessed: false }
  // the delivered count read as letters O ("O/523"): it is never stored, and the total is printed in digits
  if ((m = /^[Oo]+\/(\d+)$/.exec(t))) return { text: `0/${m[1]}`, guessed: false }
  if ((m = /^([\dOo]+)\/([\dOo]+)$/.exec(t))) return { text: `${m[1]!.replace(/o/gi, '0')}/${m[2]!.replace(/o/gi, '0')}`, guessed: true }
  if ((m = /^(\d+)[|lI\\](\d+)$/.exec(t))) return { text: `${m[1]}/${m[2]}`, guessed: true }
  if ((m = /^0[17](\d+)$/.exec(t))) return { text: `0/${m[1]}`, guessed: true }
  if ((m = /^(\d+)$/.exec(t))) return { text: m[1]!, guessed: true }
  return null
}

interface Objective {
  commodity: Found
  scu: Found | null
  destination: Found
  /** every place its cargo is collected, in screen order */
  pickups: Found[]
}

function objectives(lines: Line[]): Objective[] {
  const out: Objective[] = []
  const seen = new Set<string>()
  const add = (o: Objective): void => {
    const key = `${o.commodity.text}|${o.destination.text}|${o.scu?.text ?? ''}`.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    out.push(o)
  }
  const collects: { commodity: string; pickup: Found }[] = []

  for (const s of sentences(lines)) {
    const deliver = DELIVER.exec(s.text)
    if (deliver) {
      const scu = scuText(deliver[1]!)
      add({
        commodity: { text: clean(deliver[2]!), confidence: s.confidence },
        scu: scu ? { text: scu.text, confidence: scu.guessed ? Math.min(GUESSED, s.confidence) : s.confidence } : null,
        destination: { text: clean(deliver[3]!), confidence: s.confidence },
        pickups: []
      })
      continue
    }
    const collect = COLLECT.exec(s.text)
    if (collect) collects.push({ commodity: clean(collect[1]!).toLowerCase(), pickup: { text: clean(collect[2]!), confidence: s.confidence } })
  }

  // the objective list: the commodity is the nearest usable line above each entry
  lines.forEach((l, i) => {
    const m = LIST_ENTRY.exec(strip(l.text))
    if (!m) return
    const above = lines.slice(Math.max(0, i - 3), i).reverse().find((o) => !NOT_COMMODITY.test(o.text) && !LIST_ENTRY.test(strip(o.text)))
    if (!above) return
    add({
      commodity: { text: clean(strip(above.text)), confidence: above.confidence },
      scu: { text: m[2]!.replace(/\s+/g, ''), confidence: l.confidence },
      destination: { text: clean(m[1]!), confidence: l.confidence },
      pickups: []
    })
  })

  // pickups by commodity: with one objective every place listed is a pickup of it (a place named twice counts
  // once); with several, one place for all of them, or one per objective in screen order, else none (ambiguous)
  const byCommodity = new Map<string, Found[]>()
  for (const c of collects) byCommodity.set(c.commodity, [...(byCommodity.get(c.commodity) ?? []), c.pickup])
  for (const [commodity, pickups] of byCommodity) {
    const objs = out.filter((o) => o.commodity.text.toLowerCase() === commodity)
    const places = pickups.filter((p, k) => pickups.findIndex((q) => q.text.toLowerCase() === p.text.toLowerCase()) === k)
    if (objs.length === 1 || places.length === 1) for (const o of objs) o.pickups = places
    else if (pickups.length === objs.length) objs.forEach((o, k) => (o.pickups = [pickups[k]!]))
  }
  return out
}

/**
 * The number a reward value starts with (after at most a currency sign), whole with its group separators
 * ("184,250", "184 250"); normalizeRead decides whether it is one.
 */
const rewardText = (value: string): string | null => /^\D{0,3}(\d(?:[\d.,]|\s(?=\d))*)/.exec(value)?.[1]!.replace(/[.,]$/, '') ?? null
/** The number a box size value starts with; "1 6 SCU" (a number split by OCR) is not one. */
const boxText = (value: string): string | null => /^\D{0,3}(\d+)(?!\s*\d)\s*(?:scu)?\b/i.exec(value)?.[1] ?? null

/** The box size the details prose gives, "(32 SCU or smaller)", also when it wraps onto the paragraph's next line. */
function proseBoxSize(lines: Line[]): Found | null {
  for (const [i, l] of lines.entries()) {
    const m = OR_SMALLER.exec(l.text)
    if (m) return { text: m[1]!, confidence: l.confidence }
    const j = nextInColumn(lines, i)
    if (j === null) continue
    const wrapped = OR_SMALLER.exec(`${l.text} ${lines[j]!.text}`)
    if (wrapped) return { text: wrapped[1]!, confidence: Math.min(l.confidence, lines[j]!.confidence) }
  }
  return null
}

/**
 * Lines of a mobiGlas contract screen, as OCR found them, to a RawRead. Fields are found by their labels
 * ("Reward", "Max Container Size", "Contracted By") and the objective sentences ("Deliver 0/64 SCU of X to Y",
 * "Collect X from Y"); each field's confidence is that of the line(s) it came from. The title (see titleOf)
 * is taken only when a label is found. Anything not found is null.
 */
export function parseOcrLines(input: OcrLine[]): RawRead {
  const lines = readingOrder(input)
  const confidence: Record<string, number> = {}
  const take = (key: string, found: Found | null, text: (v: string) => string | null = (v) => v): string | null => {
    const value = found ? text(found.text) : null
    if (value === null || value === '') return null
    confidence[key] = found!.confidence
    return value
  }

  const find = (label: RegExp): Found | null => {
    const i = lines.findIndex((l) => label.test(strip(l.text)))
    return i < 0 ? null : labelValue(lines, i, label)
  }

  const title = take('title', titleOf(lines))
  const issuer = take('issuer', find(ISSUER_LABEL), (v) => clean(v))
  const reward = take('reward', find(REWARD_LABEL), rewardText)

  let maxBoxSize = take('maxBoxSize', find(MAX_BOX_LABEL), boxText)
  if (maxBoxSize === null) maxBoxSize = take('maxBoxSize', proseBoxSize(lines))

  const objs = objectives(lines).map((o, i) => ({
    commodity: take(`objectives.${i}.commodity`, o.commodity),
    scu: take(`objectives.${i}.scu`, o.scu),
    pickup: null,
    // amounts are not on the screen
    pickups: o.pickups.filter((p) => p.text !== '').map((p, j) => ({ location: take(`objectives.${i}.pickups.${j}.location`, p), scu: null })),
    destination: take(`objectives.${i}.destination`, o.destination)
  }))

  return { title, issuer, reward, maxBoxSize, objectives: objs, confidence }
}
