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

  it('the terminal comes back as a freight read with the tile features', async () => {
    const recognize = vi.fn(async (img: Bitmap) => (img === IMAGE ? [line('FREIGHT MANAGER'), line('(WAREHOUSE)', 20, 4)] : []))
    const out = await scanForFreight(IMAGE, recognize, [])
    expect(out.kind).toBe('freight')
    expect(out.kind === 'freight' && out.read.groups).toEqual([])
    expect(out.kind === 'freight' && out.features).toEqual([])
  })
})
