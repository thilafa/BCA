// Timing test for a freight terminal read's pixel work (fix round 1, I9): the 2× panel pass (scaling, levels and
// stretch) and the thumbnails, with OCR stubbed out. It runs in the OCR worker, but a SCAN still waits for it.
import { describe, expect, it } from 'vitest'
import { parseFreightLines, thumbnailRegion } from '@core/reader/freight/parse'
import { greyLevels, scaleRegion, stretchContrast, thumbFeatures } from '@core/reader/freight/thumb'
import type { Bitmap, TextLine } from '@core/reader/freight/types'
import { freightLines } from '../../src/main/reader/freightOcr'

// measured about 340 ms on the owner's PC for a 2560 × 1440 crop (it was about 840 ms before the histogram and the
// fixed-point scaling); the margin keeps the test steady on a busy machine
const BUDGET_MS = 600

/** median of `runs` timed calls after one untimed warm-up call */
async function medianMs(fn: () => Promise<unknown>, runs = 5): Promise<number> {
  await fn()
  const times: number[] = []
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now()
    await fn()
    times.push(performance.now() - t0)
  }
  times.sort((a, b) => a - b)
  return times[Math.floor(runs / 2)]!
}

/** a 2560 × 1440 terminal crop, mid grey with noise (so the level histogram is spread) */
function frame(): Bitmap {
  const width = 2560
  const height = 1440
  const data = new Uint8Array(width * height * 4)
  let seed = 7
  for (let i = 0; i < data.length; i += 4) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    const v = 30 + (seed % 120)
    data[i] = v
    data[i + 1] = v
    data[i + 2] = v
    data[i + 3] = 255
  }
  return { width, height, data }
}

const at = (text: string, x: number, y: number, w: number, h: number): TextLine => ({ text, confidence: 0.97, box: { x, y, w, h } })
const FIRST = [at('FREIGHT MANAGER', 40, 20, 500, 70), at('(ELEVATOR)', 1000, 140, 200, 50), at('(WAREHOUSE)', 1300, 150, 240, 55)]
const BADGES = Array.from({ length: 8 }, (_, i) => at(`X${i + 1}`, 1500 + (i % 4) * 260, 450 + Math.floor(i / 4) * 300, 40, 26))

describe('freight read pixel work', () => {
  it(`the panel pass and eight thumbnails take under ${BUDGET_MS} ms`, async () => {
    const img = frame()
    const ms = await medianMs(async () => {
      await freightLines(img, FIRST, async () => [])
      const text = parseFreightLines([...FIRST, at('HEADER > TITLE', 1320, 400, 600, 40), ...BADGES], img.width)
      for (const g of text.groups) for (const t of g.tiles) thumbFeatures(img, thumbnailRegion(t.badge, text.pitch!, img), text.pitch!, text.slope)
    })
    expect(ms).toBeLessThan(BUDGET_MS)
  })

  it('levels by histogram: a 4K panel in well under 100 ms', async () => {
    const img = scaleRegion(frame(), { x: 0, y: 0, w: 2560, h: 1440 }, 1.5)
    const ms = await medianMs(async () => stretchContrast(img, greyLevels(img)))
    expect(ms).toBeLessThan(100)
  })
})
