// One SCAN (Polish 2 §4.1, fix round 1 M3/I9): with a freight crop, a cheap OCR of its top strip decides; without
// one, only an OCR contract read (which runs OCR anyway) can find the terminal. The freight read itself runs in the
// OCR worker. A contract SCAN never gets an extra full OCR pass.
import { describe, expect, it, vi } from 'vitest'
import type { Bitmap, TextLine } from '@core/reader/freight/types'
import type { ReadResult } from '@core/reader/types'
import { CAPTURE_NO_CROP, READ_TIMED_OUT, type ReaderProvider } from '@shared/protocol'
import type { FreightScan } from '../../../src/main/reader/freightScan'
import { rememberLastOcr, scanScreen, STRIP_MAX_WIDTH, STRIP_SHARE, topStrip, type ScanDeps } from '../../../src/main/reader/scan'
import { OcrTimeout } from '../../../src/main/reader/ocrThread'
import { panelRegions } from '@core/reader/freight/parse'
import { scanForFreight } from '../../../src/main/reader/freightScan'
import { drawTiles } from '../../core/reader/freight/synthetic'

const at = (text: string, x: number, y: number, w: number, h: number): TextLine => ({ text, confidence: 0.97, box: { x, y, w, h } })
const IMAGE: Bitmap = { width: 100, height: 100, data: new Uint8Array(100 * 100 * 4).fill(40) }
const FREIGHT_SCAN: FreightScan = {
  kind: 'freight',
  read: { elevator: { selected: null, used: 0, total: 896 }, warehouse: { selected: null, used: 0, total: 5000 }, groups: [] },
  features: []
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
const PNG = new Uint8Array([1])
const FREIGHT_PNG = new Uint8Array([2])

function deps(over: Partial<ScanDeps> = {}, provider: ReaderProvider = 'ocr') {
  const remember = vi.fn()
  const d = {
    readContract: vi.fn(async () => CONTRACT),
    decode: vi.fn(() => IMAGE),
    recognizeStrip: vi.fn(async (): Promise<TextLine[]> => [at('FREIGHT MANAGER', 2, 2, 40, 8)]),
    scanFreight: vi.fn(async (): Promise<FreightScan> => FREIGHT_SCAN),
    prime: vi.fn(),
    ocrAvailable: () => true,
    templates: { list: () => [], remember },
    provider: () => provider,
    newId: () => 'freight-read',
    clock: () => new Date('2026-11-27T12:00:00.000Z'),
    now: () => 0,
    ...over
  }
  return { ...d, remember }
}

describe('scanScreen with a freight crop', () => {
  it('reads only the top strip first; the terminal title there makes it a freight read, done in the worker', async () => {
    const d = deps()
    const result = await scanScreen({ contract: PNG, freight: FREIGHT_PNG }, d)
    expect(d.decode).toHaveBeenCalledWith(FREIGHT_PNG)
    const strip = vi.mocked(d.recognizeStrip).mock.calls[0]![0] as Bitmap
    expect(strip.width).toBe(100)
    expect(strip.height).toBe(Math.ceil(100 * STRIP_SHARE))
    expect(d.scanFreight).toHaveBeenCalledWith(IMAGE, [])
    expect(d.readContract).not.toHaveBeenCalled()
    expect(result).toMatchObject({ id: 'freight-read', engine: 'paddle', freight: FREIGHT_SCAN.read, fields: { objectives: [] } })
    expect(d.remember).toHaveBeenCalledWith('freight-read', [])
  })

  it('a strip without the terminal goes straight to the contract read: no full freight pass', async () => {
    const d = deps({ recognizeStrip: vi.fn(async () => [at('Reward 1,000', 2, 2, 40, 8)]) }, 'claude')
    expect(await scanScreen({ contract: PNG, freight: FREIGHT_PNG }, d)).toBe(CONTRACT)
    expect(d.scanFreight).not.toHaveBeenCalled()
    expect(d.recognizeStrip).toHaveBeenCalledOnce()
  })

  it('a freight read that fails is reported and the contract is read', async () => {
    const onFreightError = vi.fn()
    const d = deps({ onFreightError, scanFreight: vi.fn(async () => Promise.reject(new Error('bad'))) })
    expect(await scanScreen({ contract: PNG, freight: FREIGHT_PNG }, d)).toBe(CONTRACT)
    expect(onFreightError).toHaveBeenCalledOnce()
  })

  it("a wide crop's strip is read at most STRIP_MAX_WIDTH wide (the title is large): a cheap look", async () => {
    const wide: Bitmap = { width: 2560, height: 1000, data: new Uint8Array(2560 * 1000 * 4) }
    const d = deps({ decode: vi.fn(() => wide) })
    await scanScreen({ contract: PNG, freight: FREIGHT_PNG }, d)
    const strip = vi.mocked(d.recognizeStrip).mock.calls[0]![0] as Bitmap
    expect(strip.width).toBe(STRIP_MAX_WIDTH)
    expect(strip.height).toBe(Math.round(Math.ceil(1000 * STRIP_SHARE) * (STRIP_MAX_WIDTH / 2560)))
  })

  it('a freight read that times out falls back to the contract read', async () => {
    const onFreightError = vi.fn()
    const d = deps({ onFreightError, scanFreight: vi.fn(async () => Promise.reject(new OcrTimeout())) })
    expect(await scanScreen({ contract: PNG, freight: FREIGHT_PNG }, d)).toBe(CONTRACT)
  })

  it('a strip check that times out falls back to the contract read', async () => {
    const d = deps({ recognizeStrip: vi.fn(async () => Promise.reject(new OcrTimeout())) })
    expect(await scanScreen({ contract: PNG, freight: FREIGHT_PNG }, d)).toBe(CONTRACT)
    expect(d.scanFreight).not.toHaveBeenCalled()
  })

  it('a timeout with no contract crop to fall back on says READ TIMED OUT — TRY AGAIN', async () => {
    const d = deps({ scanFreight: vi.fn(async () => Promise.reject(new OcrTimeout())) })
    const result = await scanScreen({ contract: null, freight: FREIGHT_PNG }, d)
    expect(result.error).toBe(READ_TIMED_OUT)
    expect(d.readContract).not.toHaveBeenCalled()
  })

  it('without a contract crop, a screen that is not the terminal is not read', async () => {
    const d = deps({ recognizeStrip: vi.fn(async () => []) })
    const result = await scanScreen({ contract: null, freight: FREIGHT_PNG }, d)
    expect(result.error).toBe(CAPTURE_NO_CROP)
    expect(d.readContract).not.toHaveBeenCalled()
  })
})

describe('scanScreen without a freight crop', () => {
  it('with OCR as the reader, a freight read that times out goes on as the contract read', async () => {
    const d = deps({ scanFreight: vi.fn(async () => Promise.reject(new OcrTimeout())) })
    expect(await scanScreen({ contract: PNG, freight: null }, d)).toBe(CONTRACT)
  })

  it('with OCR as the reader, its own OCR pass finds the terminal, and a contract keeps those lines for its read', async () => {
    const d = deps({ scanFreight: vi.fn(async (): Promise<FreightScan> => ({ kind: 'contract', lines: [at('Reward', 0, 0, 5, 5)] })) })
    expect(await scanScreen({ contract: PNG, freight: null }, d)).toBe(CONTRACT)
    expect(d.scanFreight).toHaveBeenCalledWith(IMAGE, [])
    expect(d.prime).toHaveBeenCalledWith(IMAGE, [at('Reward', 0, 0, 5, 5)])
    expect(d.recognizeStrip).not.toHaveBeenCalled()
    expect(d.readContract).toHaveBeenCalledWith(PNG)
  })

  it('with OCR as the reader, a terminal on the contract crop is read as freight', async () => {
    const d = deps()
    expect((await scanScreen({ contract: PNG, freight: null }, d)).freight).toEqual(FREIGHT_SCAN.read)
    expect(d.readContract).not.toHaveBeenCalled()
  })

  it('with an AI reader, nothing is OCR’d first: the contract SCAN is as fast as before', async () => {
    const d = deps({}, 'claude')
    expect(await scanScreen({ contract: PNG, freight: null }, d)).toBe(CONTRACT)
    expect(d.decode).not.toHaveBeenCalled()
    expect(d.recognizeStrip).not.toHaveBeenCalled()
    expect(d.scanFreight).not.toHaveBeenCalled()
  })

  it('goes straight to the contract read without OCR models', async () => {
    const d = deps({ ocrAvailable: () => false })
    expect(await scanScreen({ contract: PNG, freight: FREIGHT_PNG }, d)).toBe(CONTRACT)
    expect(d.decode).not.toHaveBeenCalled()
  })
})

describe('topStrip', () => {
  it('copies the top rows of an image', () => {
    const img: Bitmap = { width: 2, height: 10, data: Uint8Array.from({ length: 80 }, (_, i) => i) }
    const strip = topStrip(img, 0.2)
    expect([strip.width, strip.height]).toEqual([2, 2])
    expect([...strip.data]).toEqual([...img.data.subarray(0, 16)])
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

  it('takes lines read elsewhere (the worker scan) for an image', async () => {
    const img: Bitmap = { width: 1, height: 1, data: new Uint8Array(4) }
    const recognize = vi.fn(async () => [])
    const memo = rememberLastOcr(() => img, recognize)
    memo.prime(img, [at('Reward', 0, 0, 1, 1)])
    expect(await memo.recognize(img)).toEqual([at('Reward', 0, 0, 1, 1)])
    expect(recognize).not.toHaveBeenCalled()
  })

  it('does not remember a failed recognition', async () => {
    const img: Bitmap = { width: 1, height: 1, data: new Uint8Array(4) }
    const recognize = vi.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValueOnce([])
    const memo = rememberLastOcr(() => img, recognize)
    await expect(memo.recognize(img)).rejects.toThrow('busy')
    await expect(memo.recognize(img)).resolves.toEqual([])
  })
})

/** a 1200 × 600 terminal: the panel labels, a header and the synthetic tiles (4 SCU × 1, 32 SCU × 8) in the warehouse */
function terminal(): { img: Bitmap; lines: TextLine[] } {
  const OFFSET = { x: 600, y: 200 }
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

describe('the freight read in the worker (scanForFreight) on a synthetic terminal', () => {
  it('reads the counts, the tiles and their sizes, with the features for teaching', async () => {
    const { img, lines } = terminal()
    const out = await scanForFreight(img, fakeOcr(img, lines), [])
    if (out.kind !== 'freight') throw new Error('not read as freight')
    expect(out.read.elevator).toEqual({ selected: null, used: 0, total: 896 })
    expect(out.read.groups).toHaveLength(1)
    expect(out.read.groups[0]).toMatchObject({ panel: 'warehouse', contractor: 'RED WIND LINEHAUL', title: 'ENDGAME, GASLIGHT > RUIN STATION' })
    expect(out.read.groups[0]!.tiles.map((t) => [t.index, t.count, t.size, t.confident])).toEqual([
      [0, 1, 4, true],
      [1, 8, 32, true]
    ])
    expect(out.features).toHaveLength(2)
  })
})
