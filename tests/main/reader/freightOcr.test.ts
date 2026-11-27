// The terminal's second, larger look at each panel (Polish 2 §4.2; fix round 1 M1: every panel is checked for
// being dim, also one too large to enlarge).
import { describe, expect, it, vi } from 'vitest'
import type { Bitmap, TextLine } from '@core/reader/freight/types'
import { freightLines } from '../../../src/main/reader/freightOcr'

const at = (text: string, x: number, y: number, w: number, h: number): TextLine => ({ text, confidence: 0.97, box: { x, y, w, h } })
const flat = (width: number, height: number, grey: number): Bitmap => ({ width, height, data: new Uint8Array(width * height * 4).fill(grey) })

describe('freightLines', () => {
  it('reads each panel again, enlarged, and maps the lines back', async () => {
    const img = flat(800, 400, 200)
    const first = [at('(ELEVATOR)', 200, 20, 100, 20), at('(WAREHOUSE)', 420, 20, 120, 20), at('X1', 500, 100, 20, 10)]
    // the elevator panel (410 px wide) is read at 820 px; the warehouse's second read finds nothing
    const recognize = vi.fn(async (seen: Bitmap) => (seen === img ? first : seen.width === 820 ? [at('X8', 160, 160, 40, 20)] : []))
    const { lines, dim } = await freightLines(img, first, recognize)
    expect(recognize).toHaveBeenCalledTimes(2)
    // each panel's first-pass lines are replaced by its second read; the elevator's X8 is mapped back to 1×
    expect(lines.map((l) => l.text)).toEqual(['X8'])
    expect(lines.find((l) => l.text === 'X8')!.box).toEqual({ x: 80, y: 100, w: 20, h: 10 })
    expect(dim).toEqual([])
  })

  it('marks a dim panel, also one too large to enlarge', async () => {
    const img = flat(4000, 2600, 60)
    const first = [at('(ELEVATOR)', 1500, 20, 300, 60), at('(WAREHOUSE)', 2000, 20, 300, 60)]
    const recognize = vi.fn(async () => first)
    const { dim } = await freightLines(img, first, recognize)
    // neither panel can be enlarged (over 1920 px): no second read, but both are dim
    expect(recognize).not.toHaveBeenCalled()
    expect(dim).toHaveLength(2)
  })
})
