import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { boxLabelTexture } from '../../src/client/components/hold/sizeLabel'

// The box-top label: the cargo mark large, the SCU size small, drawn once per pair and shared by every such box.

/** what the label draws, in order: the text, its font and where */
interface Drawn {
  text: string
  font: string
  x: number
  y: number
}

let drawn: Drawn[] = []

beforeEach(() => {
  drawn = []
  // jsdom has no 2D canvas: a recording stand-in, every glyph 0.6 em wide (a monospace face)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const g = {
      canvas: this,
      font: '',
      fillStyle: '',
      textAlign: 'start',
      textBaseline: 'alphabetic',
      measureText(text: string) {
        return { width: text.length * 0.6 * Number(/(\d+)px/.exec(g.font)?.[1] ?? 0) }
      },
      fillText(text: string, x: number, y: number) {
        drawn.push({ text, font: g.font, x, y })
      }
    }
    return g as unknown as CanvasRenderingContext2D
  } as unknown as HTMLCanvasElement['getContext'])
})
afterEach(() => vi.restoreAllMocks())

const px = (d: Drawn): number => Number(/(\d+)px/.exec(d.font)![1])

describe('boxLabelTexture', () => {
  it('one texture per mark and size: the cache key covers both', () => {
    const a = boxLabelTexture('PI', '32')
    expect(boxLabelTexture('PI', '32')).toBe(a)
    expect(boxLabelTexture('PI', '16')).not.toBe(a)
    expect(boxLabelTexture('GO', '32')).not.toBe(a)
    // the pair is the key, not the text it adds up to
    expect(boxLabelTexture('P', 'I32')).not.toBe(a)
    expect(boxLabelTexture('??', '32')).not.toBe(boxLabelTexture('??', '1'))
  })

  it('draws a pair once, however many boxes wear it', () => {
    boxLabelTexture('SC', '8')
    boxLabelTexture('SC', '8')
    expect(drawn.map((d) => d.text)).toEqual(['SC', '8'])
  })

  it('the mark large on the left, the size smaller at its right on the same baseline, both inside the 2:1 card', () => {
    for (const [mark, size] of [['AU', '1'], ['AU', '2'], ['WW', '32'], ['??', '24']] as const) {
      drawn = []
      const texture = boxLabelTexture(mark, size)
      const canvas = texture.image as HTMLCanvasElement
      expect(canvas.width).toBe(2 * canvas.height)
      const [m, s] = drawn as [Drawn, Drawn]
      expect([m.text, s.text]).toEqual([mark, size])
      expect(px(m)).toBeGreaterThanOrEqual(1.5 * px(s))
      expect(s.y).toBe(m.y)
      const markEnd = m.x + mark.length * 0.6 * px(m)
      const sizeEnd = s.x + size.length * 0.6 * px(s)
      expect(m.x).toBeGreaterThanOrEqual(0)
      expect(s.x).toBeGreaterThan(markEnd)
      expect(sizeEnd).toBeLessThanOrEqual(canvas.width)
      // the pair sits centred on the card
      expect(m.x + sizeEnd).toBeCloseTo(canvas.width, 0)
    }
  })
})
