// The FREIGHT MANAGER terminal's text (Polish 2 §4.1–4.2): which screen a read shows, the panels' counts, the
// contract headers and the tiles' count badges. The terminal is an in-world screen, usually seen at an angle, so
// its rows are tilted: rows are followed along the slope of the badge rows.
import type { FreightPanel, FreightText, GroupText, PanelCounts, Rect, TextLine, TileText } from './types'

export type ScreenKind = 'contract' | 'freight'

const FREIGHT_TITLE = /fr[e3]ight\s*manag/i
/** a panel label alone on its line, "(WAREHOUSE)", "(ELEVATOR]" (not the MOVE TO … buttons) */
const PANEL_LABEL: Record<FreightPanel, RegExp> = {
  elevator: /^[([{|]?\s*[e3]l[e3]vat[o0]r\s*[)\]}|]?$/i,
  warehouse: /^[([{|]?\s*war[e3]h[o0]u?s[e3]\s*[)\]}|]?$/i
}
/** a bracketed label is the terminal's; a bare word could be prose */
const BRACKETED = /^[([{]|[)\]}]$/

/** The screen a read shows: the terminal's title or one of its bracketed panel labels make it the freight terminal. */
export function classifyScreen(lines: readonly Pick<TextLine, 'text'>[]): ScreenKind {
  const freight = lines.some((l) => {
    const t = l.text.trim()
    return FREIGHT_TITLE.test(t) || ((PANEL_LABEL.elevator.test(t) || PANEL_LABEL.warehouse.test(t)) && BRACKETED.test(t))
  })
  return freight ? 'freight' : 'contract'
}

const SELECTED = /^s[e3]l[e3]ct[e3]?d?\s*:?\s*(.*)$/i
const CAPACITY = /^c[a@]p[a@]c[il1|]t[yv]?\s*:?\s*(.*)$/i
/** "263/896 SCU", "-440/5000 scu" */
const USED_TOTAL = /([\dOo][\d,Oo]*)\s*[/|]\s*(\d[\d,]*)/
/** the terminal's own controls and labels: never a header */
const CHROME =
  /^(?:clear|filters?|un?select|select|all\s*shown|shown|expand|search|capac|move\s*to|lowered|raised|claim\s*mode|v\s*lowered|freight|s[cс][uv])\b/i
/** a count badge, "X8", "x 5", "XB" (8), "XI" (1) */
const BADGE = /^[xX×]\s*([0-9OoIl|BSZ]{1,3})$/
/** a badge whose digit was lost: an X alone (the thin "1" is the one usually lost) */
const LONE_X = /^[xX×]$/
const LOOK_ALIKES: Record<string, string> = { o: '0', O: '0', I: '1', l: '1', '|': '1', B: '8', S: '5', Z: '2' }
/** a badge read with less confidence than this is a guess */
const BADGE_CONFIDENCE = 0.6
/** without two badges in a row, a tile is this many badge heights wide */
const PITCH_PER_BADGE_HEIGHT = 9.5
/** below its badge, a tile's thumbnail takes this much of the pitch; a header below that is the next group's */
const THUMB_DEPTH = 0.75
/** the most a row may tilt (dy/dx); more is a misread */
const MAX_SLOPE = 0.15

const right = (r: Rect): number => r.x + r.w
const letters = (s: string): number => (s.match(/[a-z]/gi) ?? []).length
const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length === 0 ? 0 : s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2
}
const toInt = (s: string): number | null => {
  const digits = s.replace(/,/g, '').replace(/[Oo]/g, '0')
  return /^\d+$/.test(digits) ? Number(digits) : null
}

/** The count of a badge's text, and whether it took a look-alike to read it. */
export function badgeCount(text: string): { count: number; lookAlike: boolean } | null {
  const m = BADGE.exec(text.trim())
  if (!m) return null
  const raw = m[1]!
  const digits = [...raw].map((c) => LOOK_ALIKES[c] ?? c).join('')
  const count = Number(digits)
  return Number.isInteger(count) && count > 0 ? { count, lookAlike: digits !== raw } : null
}

/** The value of a label line: the rest of its text, else the nearest line right of it on its row. */
function valueOf(lines: TextLine[], label: TextLine, rest: string): string {
  if (rest.trim() !== '') return rest
  const cy = label.box.y + label.box.h / 2
  const row = lines
    .filter((l) => l !== label && Math.abs(l.box.y + l.box.h / 2 - cy) < label.box.h * 0.6 && l.box.x > label.box.x && l.box.x - right(label.box) < 4 * label.box.h)
    .sort((a, b) => a.box.x - b.box.x)
  return row[0]?.text ?? ''
}

function counts(lines: TextLine[], panelOf: (r: Rect) => FreightPanel): Record<FreightPanel, PanelCounts> {
  const out: Record<FreightPanel, PanelCounts> = {
    elevator: { selected: null, used: null, total: null },
    warehouse: { selected: null, used: null, total: null }
  }
  for (const l of lines) {
    const text = l.text.trim()
    if (/select\s*all|unselect|all\s*shown/i.test(text)) continue
    const panel = out[panelOf(l.box)]
    const sel = SELECTED.exec(text)
    if (sel && panel.selected === null) {
      const n = /^[\dOo]+/.exec(valueOf(lines, l, sel[1]!).trim())
      if (n) panel.selected = toInt(n[0])
      continue
    }
    const cap = CAPACITY.exec(text)
    if (cap && panel.used === null) {
      const m = USED_TOTAL.exec(valueOf(lines, l, cap[1]!))
      if (m) {
        panel.used = toInt(m[1]!)
        panel.total = toInt(m[2]!)
      }
    }
  }
  return out
}

interface Badge extends TileText {
  panel: FreightPanel
  /** an X with no digit: kept only in a row with a real badge */
  lone: boolean
}

/** Where the warehouse panel starts: left of its label, else right of the elevator's label, else mid-frame. */
function splitOf(lines: readonly TextLine[], frameWidth: number): { splitX: number; labels: Partial<Record<FreightPanel, TextLine>> } {
  // a bracketed label before a bare word (the MOVE TO … buttons split into words), the topmost first
  const labelOf = (panel: FreightPanel): TextLine | undefined =>
    lines
      .filter((l) => PANEL_LABEL[panel].test(l.text.trim()))
      .sort((a, b) => Number(BRACKETED.test(b.text.trim())) - Number(BRACKETED.test(a.text.trim())) || a.box.y - b.box.y)[0]
  const warehouse = labelOf('warehouse')
  const elevator = labelOf('elevator')
  const splitX = warehouse ? warehouse.box.x - warehouse.box.h / 2 : elevator ? right(elevator.box) + elevator.box.h / 2 : frameWidth / 2
  return { splitX, labels: { ...(warehouse && { warehouse }), ...(elevator && { elevator }) } }
}

/** Each panel found, from its label down to the frame's bottom: the regions OCR reads a second time, larger. */
export function panelRegions(lines: readonly TextLine[], frame: { width: number; height: number }): Rect[] {
  const { splitX, labels } = splitOf(lines, frame.width)
  const out: Rect[] = []
  const x = Math.max(0, Math.min(frame.width, splitX))
  if (labels.elevator) out.push({ x: 0, y: labels.elevator.box.y, w: x, h: frame.height - labels.elevator.box.y })
  if (labels.warehouse) out.push({ x, y: labels.warehouse.box.y, w: frame.width - x, h: frame.height - labels.warehouse.box.y })
  return out.filter((r) => r.w > 0 && r.h > 0)
}

/**
 * Badges in rows, each row left to right, rows top to bottom: a badge joins the row whose rightmost badge is
 * on its level (along `slope`), which follows a tilted row across its tiles.
 */
function badgeRows(badges: Badge[], slope: number): Badge[][] {
  const level = (b: Badge, x: number): number => b.badge.y + b.badge.h / 2 + slope * (x - (b.badge.x + b.badge.w / 2))
  const rows: Badge[][] = []
  for (const b of [...badges].sort((a, c) => a.badge.x - c.badge.x)) {
    const cx = b.badge.x + b.badge.w / 2
    const cy = b.badge.y + b.badge.h / 2
    const row = rows
      .filter((r) => r[0]!.panel === b.panel && Math.abs(level(r[r.length - 1]!, cx) - cy) < 0.6 * Math.max(r[r.length - 1]!.badge.h, b.badge.h))
      .sort((r1, r2) => Math.abs(level(r1[r1.length - 1]!, cx) - cy) - Math.abs(level(r2[r2.length - 1]!, cx) - cy))[0]
    if (row) row.push(b)
    else rows.push([b])
  }
  const deskewed = (r: Badge[]): number => r[0]!.badge.y + r[0]!.badge.h / 2 - slope * r[0]!.badge.x
  return rows.filter((r) => r.some((b) => !b.lone)).sort((a, c) => deskewed(a) - deskewed(c))
}

/** The tilt of the badge rows: the median slope between neighbouring badges on one level. */
function slopeOf(badges: Badge[]): number {
  const slopes: number[] = []
  const sorted = [...badges].sort((a, b) => a.badge.x - b.badge.x)
  for (const [i, a] of sorted.entries()) {
    const b = sorted.slice(i + 1).find((c) => c.panel === a.panel && Math.abs(c.badge.y - a.badge.y) < (c.badge.x - a.badge.x) * MAX_SLOPE + a.badge.h)
    if (!b || b.badge.x - a.badge.x < 2 * a.badge.h) continue
    slopes.push((b.badge.y + b.badge.h / 2 - (a.badge.y + a.badge.h / 2)) / (b.badge.x + b.badge.w / 2 - (a.badge.x + a.badge.w / 2)))
  }
  const s = median(slopes.filter((v) => Math.abs(v) <= MAX_SLOPE))
  return Number.isFinite(s) ? s : 0
}

/** The rep tag after a title, "[200–4,000 REP]", possibly cut. */
const REP_TAG = /\s*[[(]?\s*[\d,.]+\s*[-–—]\s*[\d,.]+\s*(?:rep)?\s*[\])jJ]?\s*$/i

/**
 * A header's lines: the contractor (the top line at the header's left edge, without ">" or ","), then the title as
 * rows along the slope, in reading order.
 */
function header(input: TextLine[], slope: number): { contractor: string | null; title: string | null; confidence: number } {
  if (input.length === 0) return { contractor: null, title: null, confidence: 0 }
  const left = Math.min(...input.map((l) => l.box.x))
  const leftColumn = input.filter((l) => l.box.x - left < 1.5 * l.box.h).sort((a, b) => a.box.y - b.box.y)
  const level = (l: TextLine): number => l.box.y + l.box.h / 2 - slope * l.box.x
  // the top line with the pieces the detector split it into, left to right
  const contractorLine = [leftColumn[0]!]
  for (;;) {
    const last = contractorLine[contractorLine.length - 1]!
    const next = input.find(
      (l) => !contractorLine.includes(l) && l.box.x > last.box.x && l.box.x - (last.box.x + last.box.w) < 1.5 * last.box.h && Math.abs(level(l) - level(last)) < 0.35 * Math.min(l.box.h, last.box.h)
    )
    if (!next) break
    contractorLine.push(next)
  }
  const contractorText = contractorLine.map((l) => l.text.trim()).join(' ')
  const isContractor = input.length > contractorLine.length && !/[>,]/.test(contractorText)
  const lines = isContractor ? input.filter((l) => !contractorLine.includes(l)) : input
  const rows: TextLine[][] = []
  for (const l of [...lines].sort((a, b) => level(a) - level(b))) {
    const row = rows[rows.length - 1]
    const last = row?.[row.length - 1]
    // header lines sit close together: only pieces well within one line height are one row
    if (row && last && Math.abs(level(l) - level(last)) < 0.35 * Math.min(l.box.h, last.box.h)) row.push(l)
    else rows.push([l])
  }
  const title = rows
    .map((row) =>
      row
        .sort((a, b) => a.box.x - b.box.x)
        .map((l) => l.text.trim())
        .join(' ')
    )
    .join(' ')
    .replace(/\s{2,}/g, ' ')
    .replace(REP_TAG, '')
    .trim()
  return {
    contractor: isContractor ? contractorText.replace(/[\s\-–]+$/, '').trim() : null,
    title: title === '' ? null : title,
    confidence: Math.min(...input.map((l) => l.confidence))
  }
}

/**
 * The terminal's text: the panels' SELECTED and CAPACITY, and per contract header its tiles' count badges. The
 * "(WAREHOUSE)" label's left edge splits the panels. Each badge row is a group: with header text above it (below
 * the previous row's thumbnails) a contract's; without, a `continues` group (wrapped tiles, or a missed header).
 * An X whose digit was lost, in a row with real badges, is a tile of unknown count.
 */
export function parseFreightLines(input: readonly TextLine[], frameWidth: number): FreightText {
  const lines = input.filter((l) => l.text.trim() !== '')
  const { splitX, labels } = splitOf(lines, frameWidth)
  const panelOf = (r: Rect): FreightPanel => (r.x + r.w / 2 < splitX ? 'elevator' : 'warehouse')
  const { elevator, warehouse } = counts(lines, panelOf)

  const badges: Badge[] = []
  for (const l of lines) {
    const b = badgeCount(l.text)
    const panel = panelOf(l.box)
    if (b) badges.push({ count: b.count, countUncertain: b.lookAlike || l.confidence < BADGE_CONFIDENCE, badge: l.box, panel, lone: false })
    else if (LONE_X.test(l.text.trim())) badges.push({ count: null, countUncertain: true, badge: l.box, panel, lone: true })
  }
  const real = badges.filter((b) => !b.lone)
  const badgeH = median(real.map((b) => b.badge.h))
  // a lone X is a badge only when shaped like one
  const usable = badges.filter((b) => !b.lone || (b.badge.h < 1.6 * badgeH && b.badge.w < 2 * badgeH))
  const slope = slopeOf(real)
  const rows = badgeRows(usable, slope)
  const gaps = rows.flatMap((r) => r.slice(1).map((b, i) => right(b.badge) - right(r[i]!.badge)))
  const minGap = Math.min(...gaps.filter((g) => g > 3 * badgeH))
  const pitch = Number.isFinite(minGap) ? minGap : null
  const tilePitch = pitch ?? PITCH_PER_BADGE_HEIGHT * badgeH

  // the panel's own controls end where its content starts
  const top: Record<FreightPanel, number> = { elevator: 0, warehouse: 0 }
  for (const panel of ['elevator', 'warehouse'] as const) {
    const label = labels[panel]
    const controls = lines.filter((l) => panelOf(l.box) === panel && (/select\s*all|unselect|expand|capac/i.test(l.text) || USED_TOTAL.test(l.text)))
    top[panel] = Math.max(label ? label.box.y + label.box.h : 0, ...controls.map((l) => l.box.y + l.box.h / 2))
  }

  const badgeBoxes = new Set(badges.map((b) => b.badge))
  const texts = lines.filter(
    (l) => !badgeBoxes.has(l.box) && letters(l.text) >= 3 && !CHROME.test(l.text.trim()) && !USED_TOTAL.test(l.text) && l.box.h >= 0.6 * badgeH
  )
  const level = (r: Rect): number => r.y + r.h / 2 - slope * r.x

  const groups: GroupText[] = []
  const floor: Record<FreightPanel, number> = { elevator: -Infinity, warehouse: -Infinity }
  const lastOf: Partial<Record<FreightPanel, GroupText>> = {}
  for (const row of rows) {
    const panel = row[0]!.panel
    const rowTop = Math.min(...row.map((b) => level(b.badge) - b.badge.h / 2))
    const above = texts.filter((l) => panelOf(l.box) === panel && l.box.y + l.box.h / 2 > top[panel] && level(l.box) > floor[panel] && level(l.box) < rowTop)
    const tiles = row.map(({ count, countUncertain, badge }): TileText => ({ count, countUncertain, badge }))
    // a row under no header may wrap the previous contract's tiles, or its own header was missed: it is never
    // merged, only flagged (the review prefills the contract above it)
    const continues = above.length === 0 && lastOf[panel] !== undefined
    const h = header(above, slope)
    const group: GroupText = { panel, contractor: h.contractor, title: h.title, titleConfidence: h.confidence, continues, tiles }
    groups.push(group)
    lastOf[panel] = group
    floor[panel] = Math.max(...row.map((b) => level(b.badge) + b.badge.h / 2)) + THUMB_DEPTH * tilePitch
  }
  return { elevator, warehouse, groups, pitch: pitch ?? (badges.length > 0 ? tilePitch : null), slope, splitX }
}

/**
 * Where to look for a tile's box thumbnail: below its badge, one tile pitch wide, ending at the badge's right
 * edge (the badge sits in the tile's top right corner), clipped to the frame.
 */
export function thumbnailRegion(badge: Rect, pitch: number, frame: { width: number; height: number }): Rect {
  const x0 = Math.max(0, right(badge) - 0.95 * pitch)
  const x1 = Math.min(frame.width, right(badge) + 0.02 * pitch)
  const y0 = Math.max(0, badge.y + badge.h + 0.02 * pitch)
  const y1 = Math.min(frame.height, badge.y + badge.h + THUMB_DEPTH * pitch)
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) }
}
