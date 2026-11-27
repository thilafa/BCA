// The freight scan that runs in the OCR worker (fix round 1, I9): OCR, classify, and for the terminal the whole
// freight read (the 2x panel pass and the thumbnails), so the main process never does that pixel work.
import { describe, expect, it, vi } from 'vitest'
import type { Bitmap } from '@core/reader/freight/types'
import { scanForFreight } from '../../../src/main/reader/freightScan'
import type { OcrLine } from '../../../src/main/reader/paddleParse'

const IMAGE: Bitmap = { width: 40, height: 20, data: new Uint8Array(40 * 20 * 4).fill(40) }
const line = (text: string, x = 0, y = 0): OcrLine => ({ text, confidence: 0.95, box: { x, y, w: 10, h: 4 } })

describe('scanForFreight', () => {
  it('a contract screen comes back as its lines, read once', async () => {
    const recognize = vi.fn(async () => [line('Reward 1,000')])
    expect(await scanForFreight(IMAGE, recognize, [])).toEqual({ kind: 'contract', lines: [line('Reward 1,000')] })
    expect(recognize).toHaveBeenCalledOnce()
  })

  it('keeps a row under no header apart, marked continuing (I10: the review prefills and notes it)', async () => {
    const img: Bitmap = { width: 1200, height: 800, data: new Uint8Array(1200 * 800 * 4).fill(40) }
    const at = (text: string, x: number, y: number, w: number, h: number): OcrLine => ({ text, confidence: 0.95, box: { x, y, w, h } })
    const lines = [
      at('FREIGHT MANAGER', 20, 10, 300, 40),
      at('(WAREHOUSE)', 560, 60, 140, 24),
      at('ENDGAME, GASLIGHT > RUIN STATION', 600, 150, 400, 22),
      at('X2', 740, 200, 20, 14),
      at('X4', 900, 200, 20, 14),
      at('X1', 740, 400, 20, 14)
    ]
    // the panel's second read: the same lines at twice the size, relative to the panel
    const recognize = vi.fn(async (seen: Bitmap) =>
      seen === img ? lines : lines.filter((l) => l.box.x >= 548).map((l) => at(l.text, (l.box.x - 548) * 2, (l.box.y - 60) * 2, l.box.w * 2, l.box.h * 2))
    )
    const out = await scanForFreight(img, recognize, [])
    if (out.kind !== 'freight') throw new Error('not read as freight')
    expect(out.read.groups.map((g) => [g.title, g.continues, g.tiles.map((t) => t.count)])).toEqual([
      ['ENDGAME, GASLIGHT > RUIN STATION', false, [2, 4]],
      [null, true, [1]]
    ])
  })

  it('the terminal comes back as a freight read with the tile features', async () => {
    const recognize = vi.fn(async (img: Bitmap) => (img === IMAGE ? [line('FREIGHT MANAGER'), line('(WAREHOUSE)', 20, 4)] : []))
    const out = await scanForFreight(IMAGE, recognize, [])
    expect(out.kind).toBe('freight')
    expect(out.kind === 'freight' && out.read.groups).toEqual([])
    expect(out.kind === 'freight' && out.features).toEqual([])
  })
})
