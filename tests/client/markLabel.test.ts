import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { markLabelTexture } from '../../src/client/components/hold/markLabel'

// The box-top label: the cargo mark alone, as large as the card takes, drawn once per mark and shared by every box
// of that commodity. A box's shape tells its size, so no SCU number is printed.

/** what the label draws, in order: the text, its font and where */
interface Drawn {
  text: string
  font: string
  x: number
  y: number
}

let drawn: Drawn[] = []
/** every fill in order, with the fillStyle it was drawn in: rectangles and text */
let fills: { kind: 'rect' | 'text'; style: string; x: number; y: number; w?: number; h?: number }[] = []
/** a glyph's width in em: 0.6 for the monospace face, more for a wider fallback */
let glyphEm = 0.6

beforeEach(() => {
  drawn = []
  fills = []
  glyphEm = 0.6
  // jsdom has no 2D canvas: a recording stand-in
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const g = {
      canvas: this,
      font: '',
      fillStyle: '',
      textAlign: 'start',
      textBaseline: 'alphabetic',
      measureText(text: string) {
        return { width: text.length * glyphEm * Number(/(\d+)px/.exec(g.font)?.[1] ?? 0) }
      },
      fillText(text: string, x: number, y: number) {
        drawn.push({ text, font: g.font, x, y })
        fills.push({ kind: 'text', style: g.fillStyle, x, y })
      },
      fillRect(x: number, y: number, w: number, h: number) {
        fills.push({ kind: 'rect', style: g.fillStyle, x, y, w, h })
      }
    }
    return g as unknown as CanvasRenderingContext2D
  } as unknown as HTMLCanvasElement['getContext'])
})
afterEach(() => vi.restoreAllMocks())

const px = (d: Drawn): number => Number(/(\d+)px/.exec(d.font)![1])

describe('markLabelTexture', () => {
  it('one texture per mark', () => {
    const a = markLabelTexture('PI')
    expect(markLabelTexture('PI')).toBe(a)
    expect(markLabelTexture('GO')).not.toBe(a)
    expect(markLabelTexture('??')).not.toBe(a)
  })

  it('draws a mark once, however many boxes wear it', () => {
    markLabelTexture('SC')
    markLabelTexture('SC')
    expect(drawn.map((d) => d.text)).toEqual(['SC'])
  })

  it('the mark alone, centred on the 2:1 card and filling most of it', () => {
    for (const mark of ['AU', 'WW', 'A2']) {
      drawn = []
      const canvas = markLabelTexture(mark).image as HTMLCanvasElement
      expect(canvas.width).toBe(2 * canvas.height)
      expect(drawn).toHaveLength(1)
      const m = drawn[0]!
      expect(m.text).toBe(mark)
      const width = mark.length * glyphEm * px(m)
      // large: more than two thirds of the card's width, its capitals most of the card's height
      expect(width).toBeGreaterThan((2 / 3) * canvas.width)
      expect(px(m)).toBeGreaterThan(canvas.height)
      // centred, inside the card
      expect(m.x).toBeGreaterThanOrEqual(0)
      expect(m.x + width / 2).toBeCloseTo(canvas.width / 2, 0)
      expect(m.y).toBeLessThan(canvas.height)
    }
  })

  it('with a plate, a rectangle of that colour is drawn behind the mark, then the mark in ink', () => {
    const canvas = markLabelTexture('QU', '#c9a227').image as HTMLCanvasElement
    expect(fills.map((f) => f.kind)).toEqual(['rect', 'text'])
    const [plate, mark] = fills as [(typeof fills)[0], (typeof fills)[0]]
    expect(plate.style).toBe('#c9a227')
    expect(mark.style).not.toBe('#c9a227')
    const m = drawn[0]!
    const em = px(m)
    const width = 2 * glyphEm * em
    // text width + 0.3 em, 0.95 em tall, centred on the card
    expect(plate.w).toBeCloseTo(width + 0.3 * em)
    expect(plate.h).toBeCloseTo(0.95 * em)
    expect(plate.x + plate.w! / 2).toBeCloseTo(canvas.width / 2)
    expect(plate.y + plate.h! / 2).toBeCloseTo(canvas.height / 2)
    expect(plate.x).toBeLessThan(m.x)
  })

  it('one texture per mark and plate: same pair shared, another plate a new texture', () => {
    const a = markLabelTexture('PL', '#112233')
    expect(markLabelTexture('PL', '#112233')).toBe(a)
    expect(markLabelTexture('PL', '#445566')).not.toBe(a)
    expect(markLabelTexture('PL')).not.toBe(a)
  })

  it("without a plate, nothing but the mark is drawn (today's card)", () => {
    markLabelTexture('NP')
    expect(fills.map((f) => f.kind)).toEqual(['text'])
  })

  it('a wider fallback face shrinks the mark to fit the card with its margin', () => {
    glyphEm = 0.95
    const canvas = markLabelTexture('MW').image as HTMLCanvasElement
    const m = drawn[0]!
    const width = 2 * glyphEm * px(m)
    expect(m.x).toBeGreaterThanOrEqual(4)
    expect(m.x + width).toBeLessThanOrEqual(canvas.width - 4)
    expect(width).toBeGreaterThan(0.9 * canvas.width)
  })
})
