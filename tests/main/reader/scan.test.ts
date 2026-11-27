// One SCAN: a freight terminal is read as freight, anything else as a contract (Polish 2 §4.1).
import { describe, expect, it, vi } from 'vitest'
import { panelRegions } from '@core/reader/freight/parse'
import type { Bitmap, TextLine } from '@core/reader/freight/types'
import type { ReadResult } from '@core/reader/types'
import { CAPTURE_NO_CROP } from '@shared/protocol'
import { rememberLastOcr, scanScreen, type ScanDeps } from '../../../src/main/reader/scan'
import { drawTiles } from '../../core/reader/freight/synthetic'

const OFFSET = { x: 600, y: 200 }

/** a 1200 × 600 terminal: the panel labels, a header and the synthetic tiles (4 SCU × 1, 32 SCU × 8) in the warehouse */
function terminal(): { img: Bitmap; lines: TextLine[] } {
  const tiles = drawTiles([{ size: 4 }, { size: 32 }])
  const width = 1200
  const height = 600
  const data = new Uint8Array(width * height * 4).fill(40)
  for (let y = 0; y < tiles.img.height; y++) {
    for (let x = 0; x < tiles.img.width; x++) {
      const from = (y * tiles.img.width + x) * 4
      data.set(tiles.img.data.subarray(from, from + 4), ((y + OFFSET.y) * width + x + OFFSET.x) * 4)
    }
  }
  const at = (text: string, x: number, y: number, w: number, h: number): TextLine => ({ text, confidence: 0.97, box: { x, y, w, h } })
  const badges = tiles.badges.map((b, i) => at(i === 0 ? 'X1' : 'X8', b.x + OFFSET.x, b.y + OFFSET.y, b.w, b.h))
  return {
    img: { width, height, data },
    lines: [
      at('FREIGHT MANAGER', 20, 10, 300, 40),
      at('(ELEVATOR)', 400, 60, 120, 24),
      at('(WAREHOUSE)', 560, 60, 140, 24),
      at('CAPACITY:', 20, 110, 80, 18),
      at('0/896 SCU', 104, 110, 90, 18),
      at('RED WIND LINEHAUL', 610, 150, 150, 16),
      at('ENDGAME, GASLIGHT > RUIN STATION', 610, 170, 400, 22),
      ...badges
    ]
  }
}

/** OCR: the first pass gives `lines`; the second, larger look at a panel gives that panel's lines, scaled */
function fakeOcr(img: Bitmap, lines: TextLine[]) {
  return vi.fn(async (seen: Bitmap): Promise<TextLine[]> => {
    if (seen === img) return lines
    const region = panelRegions(lines, img).find((r) => Math.round(r.w * Math.min(2, 2400 / Math.max(r.w, r.h))) === seen.width)!
    const s = seen.width / region.w
    return lines
      .filter((l) => l.box.x + l.box.w / 2 >= region.x && l.box.x + l.box.w / 2 < region.x + region.w && l.box.y + l.box.h / 2 >= region.y)
      .map((l) => ({ ...l, box: { x: (l.box.x - region.x) * s, y: (l.box.y - region.y) * s, w: l.box.w * s, h: l.box.h * s } }))
  })
}

const CONTRACT: ReadResult = {
  id: 'contract-read',
  at: '2026-11-27T12:00:00.000Z',
  engine: 'paddle',
  model: null,
  ms: 10,
  fields: { title: 'X', reward: null, maxBoxSize: null, objectives: [], uncertain: [] },
  matchedContractId: null
}

function deps(over: Partial<ScanDeps> & { img: Bitmap; lines: TextLine[] }): ScanDeps & { remember: ReturnType<typeof vi.fn> } {
  const remember = vi.fn()
  return {
    readContract: vi.fn(async () => CONTRACT),
    decode: vi.fn(() => over.img),
    recognize: fakeOcr(over.img, over.lines),
    ocrAvailable: () => true,
    templates: { list: () => [], remember },
    provider: () => 'ocr',
    newId: () => 'freight-read',
    clock: () => new Date('2026-11-27T12:00:00.000Z'),
    now: () => 0,
    ...over,
    remember
  }
}

const PNG = new Uint8Array([1])
const FREIGHT_PNG = new Uint8Array([2])

describe('scanScreen', () => {
  it('reads a freight terminal as freight: counts, tiles and their sizes, and keeps the features for teaching', async () => {
    const { img, lines } = terminal()
    const d = deps({ img, lines })
    const result = await scanScreen({ contract: PNG, freight: FREIGHT_PNG }, d)
    expect(d.readContract).not.toHaveBeenCalled()
    expect(d.decode).toHaveBeenCalledWith(FREIGHT_PNG)
    expect(result).toMatchObject({ id: 'freight-read', engine: 'paddle', matchedContractId: null, fields: { objectives: [] } })
    expect(result.freight?.elevator).toEqual({ selected: null, used: 0, total: 896 })
    expect(result.freight?.groups).toHaveLength(1)
    expect(result.freight?.groups[0]).toMatchObject({ panel: 'warehouse', contractor: 'RED WIND LINEHAUL', title: 'ENDGAME, GASLIGHT > RUIN STATION' })
    expect(result.freight?.groups[0]!.tiles.map((t) => [t.index, t.count, t.size, t.confident])).toEqual([
      [0, 1, 4, true],
      [1, 8, 32, true]
    ])
    expect(d.remember).toHaveBeenCalledWith('freight-read', [expect.objectContaining({ look: expect.any(Array) }), expect.objectContaining({ look: expect.any(Array) })])
  })

  it('reads the contract crop when the screen is not the terminal', async () => {
    const { img } = terminal()
    const d = deps({ img, lines: [{ text: 'Reward 184,250', confidence: 0.9, box: { x: 0, y: 0, w: 10, h: 10 } }] })
    expect(await scanScreen({ contract: PNG, freight: null }, d)).toBe(CONTRACT)
    expect(d.decode).toHaveBeenCalledWith(PNG)
    expect(d.readContract).toHaveBeenCalledWith(PNG)
  })

  it('goes straight to the contract read without OCR models', async () => {
    const { img, lines } = terminal()
    const d = deps({ img, lines, ocrAvailable: () => false })
    expect(await scanScreen({ contract: PNG, freight: FREIGHT_PNG }, d)).toBe(CONTRACT)
    expect(d.decode).not.toHaveBeenCalled()
  })

  it('a freight read that fails is reported and the contract is read', async () => {
    const { img, lines } = terminal()
    const onFreightError = vi.fn()
    const d = deps({ img, lines, onFreightError, decode: vi.fn(() => { throw new Error('bad image') }) })
    expect(await scanScreen({ contract: PNG, freight: null }, d)).toBe(CONTRACT)
    expect(onFreightError).toHaveBeenCalledOnce()
  })

  it('without a contract crop, a screen that is not the terminal is not read', async () => {
    const { img } = terminal()
    const d = deps({ img, lines: [] })
    const result = await scanScreen({ contract: null, freight: FREIGHT_PNG }, d)
    expect(result.error).toBe(CAPTURE_NO_CROP)
    expect(d.readContract).not.toHaveBeenCalled()
  })
})

describe('rememberLastOcr', () => {
  it('decodes and recognizes the same image once (the freight probe and the OCR contract read share it)', async () => {
    const img: Bitmap = { width: 1, height: 1, data: new Uint8Array(4) }
    const decode = vi.fn(() => img)
    const recognize = vi.fn(async () => [])
    const memo = rememberLastOcr(decode, recognize)
    const a = memo.decode(PNG)
    await memo.recognize(a)
    const b = memo.decode(PNG)
    await memo.recognize(b)
    expect(decode).toHaveBeenCalledOnce()
    expect(recognize).toHaveBeenCalledOnce()
    memo.decode(FREIGHT_PNG)
    expect(decode).toHaveBeenCalledTimes(2)
  })

  it('does not remember a failed recognition', async () => {
    const img: Bitmap = { width: 1, height: 1, data: new Uint8Array(4) }
    const recognize = vi.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValueOnce([])
    const memo = rememberLastOcr(() => img, recognize)
    await expect(memo.recognize(img)).rejects.toThrow('busy')
    await expect(memo.recognize(img)).resolves.toEqual([])
  })
})
