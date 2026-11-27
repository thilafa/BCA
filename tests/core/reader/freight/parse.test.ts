// The FREIGHT MANAGER terminal's text, on lines the project's own OCR read from the owner's five terminal shots
// (derived text only; the shots stay local). Ground truth from the owner is in each test's name.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { badgeCount, classifyScreen, panelRegions, parseFreightLines, thumbnailRegion } from '@core/reader/freight/parse'
import type { TextLine } from '@core/reader/freight/types'

const lines = (name: string): TextLine[] => JSON.parse(readFileSync(resolve(__dirname, '../../../fixtures/ocr', name), 'utf8')) as TextLine[]
/** each shot's frame width, as captured */
const WIDTH: Record<number, number> = { 25: 1542, 26: 1507, 27: 1495, 28: 1519, 29: 1543 }
const shot = (n: number) => parseFreightLines(lines(`owner-freight-${n}.lines.json`), WIDTH[n]!)
const counts = (n: number) => shot(n).groups.map((g) => ({ panel: g.panel, counts: g.tiles.map((t) => t.count) }))

const line = (text: string, x = 0, y = 0, w = 100, h = 20, confidence = 0.95): TextLine => ({ text, confidence, box: { x, y, w, h } })

describe('classifyScreen', () => {
  it('reads every owner terminal shot as the freight terminal', () => {
    for (const n of [25, 26, 27, 28, 29]) expect(classifyScreen(lines(`owner-freight-${n}.lines.json`))).toBe('freight')
  })

  it('reads the owner contract screens as contracts', () => {
    for (const name of ['owner-endgame-gaslight.lines.json', 'owner-multipickup-deliver.lines.json', 'owner-waste-placeholder.lines.json']) {
      expect(classifyScreen(lines(name))).toBe('contract')
    }
  })

  it('takes the title or a bracketed panel label, never a word of prose', () => {
    expect(classifyScreen([line('FREIGHT MANAGER')])).toBe('freight')
    expect(classifyScreen([line('(WAREHOUSE)')])).toBe('freight')
    expect(classifyScreen([line('(ELEVATOR]')])).toBe('freight')
    expect(classifyScreen([line('Elevator')])).toBe('contract')
    expect(classifyScreen([line('Use the freight elevator at the hangar')])).toBe('contract')
  })
})

describe('badgeCount', () => {
  it('reads X<n> with the look-alikes OCR makes', () => {
    expect(badgeCount('X8')).toEqual({ count: 8, lookAlike: false })
    expect(badgeCount('x 5')).toEqual({ count: 5, lookAlike: false })
    expect(badgeCount('×8')).toEqual({ count: 8, lookAlike: false })
    expect(badgeCount('XB')).toEqual({ count: 8, lookAlike: true })
    expect(badgeCount('XI')).toEqual({ count: 1, lookAlike: true })
    expect(badgeCount('X12')).toEqual({ count: 12, lookAlike: false })
    expect(badgeCount('EXPAND')).toBeNull()
    expect(badgeCount('X')).toBeNull()
    expect(badgeCount('X0')).toBeNull()
  })
})

describe('parseFreightLines on the owner shots', () => {
  it('25: one contract in the warehouse, X1 and X8; the elevator 0/5120', () => {
    const t = shot(25)
    expect(t.elevator).toEqual({ selected: null, used: 0, total: 5120 })
    expect(t.warehouse).toMatchObject({ used: 0, total: 5000 })
    expect(counts(25)).toEqual([{ panel: 'warehouse', counts: [1, 8] }])
    expect(t.groups[0]!.title).toMatch(/GASLIGHT/)
    expect(t.groups[0]!.title).toMatch(/STARLIGHT SERVICE STATION/)
    expect(t.groups[0]!.contractor).toBe('RED WIND LINEHAUL')
  })

  it('26: the same contract in a dim warehouse; the first two badges are read (the last two only by their thumbnails)', () => {
    const t = shot(26)
    expect(t.elevator).toMatchObject({ used: 0, total: 896 })
    expect(counts(26)).toEqual([{ panel: 'warehouse', counts: [1, 8] }])
  })

  it('27: moved to the elevator, 263/896, tiles X8 X1 X1 X1 in the elevator panel', () => {
    const t = shot(27)
    expect(t.elevator).toMatchObject({ used: 263, total: 896 })
    expect(t.warehouse).toMatchObject({ used: 0, total: 5000 })
    expect(counts(27)).toEqual([{ panel: 'elevator', counts: [8, 1, 1, 1] }])
    expect(t.groups[0]!.title).toMatch(/GASLIGHT/)
  })

  it('28: two contracts in the warehouse, Dudley & Daughters X5 X1 and Patch City X1 X8', () => {
    const t = shot(28)
    expect(counts(28)).toEqual([
      { panel: 'warehouse', counts: [5, 1] },
      { panel: 'warehouse', counts: [1, 8] }
    ])
    expect(t.groups[0]!.title).toMatch(/DUDLEY & DAUGHTERS/)
    expect(t.groups[1]!.title).toMatch(/ENDGAME/)
    // the contractor line is taken out of the title, also on a tilted, tightly spaced header
    expect(t.groups.map((g) => g.contractor)).toEqual(['RED WIND LINEHAUL', 'RED WIND LINEHAUL'])
    expect(t.groups.every((g) => !/LINEHAUL/.test(g.title ?? ''))).toBe(true)
  })

  it('29: all four selected, the warehouse 440/5000; the Dudley X1 lost its digit (count unknown)', () => {
    const t = shot(29)
    expect(t.warehouse).toMatchObject({ used: 440, total: 5000 })
    // OCR read the elevator's 896 as 898; the used part is what counts
    expect(t.elevator).toMatchObject({ used: 440 })
    expect(counts(29)).toEqual([
      { panel: 'warehouse', counts: [5, null] },
      { panel: 'warehouse', counts: [1, 8] }
    ])
    expect(t.groups[0]!.tiles[1]!.countUncertain).toBe(true)
    expect(t.groups[1]!.title).toMatch(/ENDGAME, aTCh CITy/)
  })

  it('measures the tile pitch and the rows tilt on every shot', () => {
    for (const n of [25, 26, 27, 28, 29]) {
      const t = shot(n)
      expect(t.pitch).toBeGreaterThan(140)
      expect(t.pitch).toBeLessThan(190)
      expect(t.slope).toBeGreaterThan(0.02)
      expect(t.slope).toBeLessThan(0.12)
    }
  })
})

describe('parseFreightLines rules', () => {
  // an upright synthetic terminal
  const terminal = (...extra: TextLine[]): TextLine[] => [
    line('FREIGHT MANAGER', 20, 10, 300, 40),
    line('(ELEVATOR)', 400, 60, 120, 24),
    line('(WAREHOUSE)', 560, 60, 140, 24),
    line('SELECTED:', 20, 90, 80, 18),
    line('2', 104, 90, 10, 18),
    line('CAPACITY:', 20, 110, 80, 18),
    line('64/896 SCU', 104, 110, 90, 18),
    line('SELECTED: 0', 900, 90, 110, 18),
    line('CAPACITY:', 900, 110, 80, 18),
    line('0/5000 SCU', 984, 110, 90, 18),
    ...extra
  ]

  it('splits the panels at the warehouse label and reads each panel counts', () => {
    const t = parseFreightLines(terminal(), 1200)
    expect(t.elevator).toEqual({ selected: 2, used: 64, total: 896 })
    expect(t.warehouse).toEqual({ selected: 0, used: 0, total: 5000 })
    expect(t.splitX).toBeCloseTo(548)
  })

  it('starts a group at header text; a row under no header is its own group, flagged as continuing (never merged)', () => {
    const t = parseFreightLines(
      terminal(
        line('RED WIND LINEHAUL -', 580, 160, 150, 16),
        line('ENDGAME, GASLIGHT > RUIN STATION | SENIOR - L [200-4,000 REP]', 580, 180, 500, 24),
        line('X2', 720, 220, 20, 14),
        line('X4', 880, 220, 20, 14),
        line('X1', 720, 380, 20, 14),
        line('COVALEX SHIPPING', 580, 520, 150, 16),
        line('ENDGAME, RUIN STATION > EVERUS HARBOR', 580, 540, 400, 24),
        line('X3', 720, 580, 20, 14)
      ),
      1200
    )
    expect(t.groups.map((g) => ({ contractor: g.contractor, title: g.title, continues: g.continues, counts: g.tiles.map((x) => x.count) }))).toEqual([
      { contractor: 'RED WIND LINEHAUL', title: 'ENDGAME, GASLIGHT > RUIN STATION | SENIOR - L', continues: false, counts: [2, 4] },
      { contractor: null, title: null, continues: true, counts: [1] },
      { contractor: 'COVALEX SHIPPING', title: 'ENDGAME, RUIN STATION > EVERUS HARBOR', continues: false, counts: [3] }
    ])
    expect(t.pitch).toBe(160)
  })

  it('keeps a lone X only in a row with real badges, as a tile of unknown count', () => {
    const t = parseFreightLines(terminal(line('HEADER > TITLE', 580, 180, 300, 24), line('X5', 720, 220, 20, 14), line('X', 882, 220, 12, 14), line('X', 1150, 40, 14, 14)), 1200)
    expect(t.groups[0]!.tiles.map((x) => [x.count, x.countUncertain])).toEqual([
      [5, false],
      [null, true]
    ])
  })

  it('reads the second, larger look at each panel: panelRegions covers both panels below their labels', () => {
    const regions = panelRegions(terminal(), { width: 1200, height: 800 })
    expect(regions).toEqual([
      { x: 0, y: 60, w: 548, h: 740 },
      { x: 548, y: 60, w: 652, h: 740 }
    ])
  })

  it('looks for a thumbnail below and left of its badge, one pitch wide', () => {
    expect(thumbnailRegion({ x: 180, y: 20, w: 20, h: 14 }, 160, { width: 1000, height: 1000 })).toEqual({ x: 48, y: 37.2, w: 155.2, h: 116.8 })
  })
})
