// Box sizes from synthetic thumbnails: the geometry guess for each size, robustness (tilt, a selected tile's
// frame, scale), the missed-tile probe, and learning a size from a taught template.
import { describe, expect, it } from 'vitest'
import { classifyBox, SIZE_PROTOTYPES, templateOf, type BoxTemplate } from '@core/reader/freight/boxSize'
import { thumbnailRegion } from '@core/reader/freight/parse'
import { greyLevels, scaleRegion, stretchContrast, thumbFeatures } from '@core/reader/freight/thumb'
import { withMissedTiles } from '@core/reader/freight/tiles'
import { FREIGHT_BOX_SIZES, type FreightText } from '@core/reader/freight/types'
import { BACKGROUND, BOX, drawTiles, type TileSpec } from './synthetic'

const PITCH = 160

function featuresOf(spec: TileSpec, pitch = PITCH) {
  const { img, badges } = drawTiles([spec], pitch)
  const f = thumbFeatures(img, thumbnailRegion(badges[0]!, pitch, img), pitch, spec.slope ?? 0)
  if (!f) throw new Error('no box found')
  return f
}

describe('thumbFeatures', () => {
  it('finds the box and measures it as fractions of the pitch', () => {
    const f = featuresOf({ size: 32 })
    expect(f.width).toBeCloseTo(SIZE_PROTOTYPES[32]!.width, 2)
    expect(f.height).toBeCloseTo(SIZE_PROTOTYPES[32]!.height, 2)
    expect(f.aspect).toBeCloseTo(f.width / f.height, 5)
    expect(f.look).toHaveLength(72)
    expect(f.contrast).toBeCloseTo(BOX - BACKGROUND, 0)
  })

  it('ignores a selected tile frame', () => {
    const framed = featuresOf({ size: 16, framed: true })
    const plain = featuresOf({ size: 16 })
    expect(framed.width).toBeCloseTo(plain.width, 2)
    expect(framed.height).toBeCloseTo(plain.height, 2)
  })

  it('takes the tilt off the height', () => {
    const tilted = featuresOf({ size: 24, slope: 0.08 })
    expect(tilted.height).toBeCloseTo(SIZE_PROTOTYPES[24]!.height, 1)
    expect(tilted.box.h).toBeGreaterThan(SIZE_PROTOTYPES[24]!.height * PITCH + 6)
  })

  it('finds nothing in an empty tile', () => {
    const { img } = drawTiles([{ size: 1, width: 0, height: 0 }])
    expect(thumbFeatures(img, { x: 0, y: 0, w: img.width, h: img.height }, PITCH)).toBeNull()
  })

  it('is deterministic', () => {
    expect(featuresOf({ size: 8, texture: 'checks' })).toEqual(featuresOf({ size: 8, texture: 'checks' }))
  })
})

describe('classifyBox by geometry', () => {
  it.each([[4], [24], [32]])('tells a %i SCU box by its proportions, confidently', (size) => {
    const guess = classifyBox(featuresOf({ size }), [])
    expect(guess).toMatchObject({ size, confident: true, source: 'geometry' })
  })

  it.each([[1], [2], [8], [16]])('guesses a %i SCU box but stays amber: its shape matches another size (1/8, 2/16)', (size) => {
    expect(classifyBox(featuresOf({ size }), [])).toMatchObject({ size, confident: false, source: 'geometry' })
  })

  it('holds at another scale and tilt', () => {
    for (const size of FREIGHT_BOX_SIZES) expect(classifyBox(featuresOf({ size, slope: 0.06 }, 200), [])?.size).toBe(size)
  })

  it('has no detail feature (the spec drops it)', () => {
    expect(featuresOf({ size: 8 })).not.toHaveProperty('detail')
  })

  it('separates the two sizes of the owner sample: 24 thicker, 32 thinner, at the same width', () => {
    expect(classifyBox(featuresOf({ size: 24, width: 0.77, height: 0.225 }), [])?.size).toBe(24)
    expect(classifyBox(featuresOf({ size: 32, width: 0.78, height: 0.161 }), [])?.size).toBe(32)
  })

  it('is unsure between two sizes whose shapes nearly coincide', () => {
    // halfway between 2 SCU (0.74 × 0.31) and 16 SCU (0.74 × 0.365)
    const guess = classifyBox(featuresOf({ size: 2, width: 0.74, height: 0.338 }), [])
    expect(guess?.confident).toBe(false)
    expect([2, 16]).toContain(guess?.size)
  })

  it('is unsure of a shape far from every size', () => {
    expect(classifyBox(featuresOf({ size: 1, width: 0.3, height: 0.6 }), [])?.confident).toBe(false)
  })

  it('never guesses a size that is not allowed', () => {
    expect(classifyBox(featuresOf({ size: 32 }), [], [1, 2, 4, 8, 16, 24])?.size).not.toBe(32)
  })
})

describe('classifyBox with taught templates', () => {
  // two kinds of box with the same proportions (halfway between 2 and 16), told apart only by their look
  const bands = (): ReturnType<typeof featuresOf> => featuresOf({ size: 2, width: 0.74, height: 0.338, texture: 'bands' })
  const checks = (): ReturnType<typeof featuresOf> => featuresOf({ size: 16, width: 0.74, height: 0.338, texture: 'checks' })

  it('uses the nearest template once the owner taught both sizes', () => {
    const taught: BoxTemplate[] = [templateOf(2, bands()), templateOf(16, checks())]
    // geometry calls both 16 (or 2): the template of the other size makes that one amber, the agreeing one sure
    const geo = classifyBox(bands(), [])!.size
    const agree = geo === 2 ? bands() : checks()
    const other = geo === 2 ? checks() : bands()
    expect(classifyBox(agree, taught)).toMatchObject({ size: geo, confident: true, source: 'template' })
    expect(classifyBox(other, taught)).toMatchObject({ size: geo === 2 ? 16 : 2, confident: false, source: 'template' })
  })

  it('falls back to the geometry when no template is close', () => {
    const taught = [templateOf(16, checks())]
    expect(classifyBox(featuresOf({ size: 32 }), taught)).toMatchObject({ size: 32, source: 'geometry' })
  })

  it('a template of the same size as the geometry makes a paired size confident', () => {
    const f = featuresOf({ size: 16, texture: 'checks' })
    expect(classifyBox(f, [])?.confident).toBe(false)
    expect(classifyBox(f, [templateOf(16, f)])).toMatchObject({ size: 16, confident: true, source: 'template' })
  })

  it('a nearest template of another size than the geometry is amber (the template size as the guess)', () => {
    const f = featuresOf({ size: 24 })
    expect(classifyBox(f, [])).toMatchObject({ size: 24, confident: true })
    expect(classifyBox(f, [templateOf(32, f)])).toMatchObject({ size: 32, confident: false, source: 'template' })
  })

  it('skips a stored template of another picture size', () => {
    const odd = { ...templateOf(32, featuresOf({ size: 24 })), look: [1, 2, 3] }
    expect(classifyBox(featuresOf({ size: 24 }), [odd])?.source).toBe('geometry')
  })
})

describe('withMissedTiles', () => {
  it('adds the tiles whose badges OCR missed, as unknown counts, and stops where the boxes end', () => {
    const { img, badges } = drawTiles([{ size: 4 }, { size: 32 }, { size: 2 }, { size: 1 }, { size: 1, width: 0, height: 0 }], PITCH)
    const text: FreightText = {
      elevator: { selected: null, used: null, total: null },
      warehouse: { selected: null, used: null, total: null },
      groups: [{ panel: 'warehouse', contractor: null, title: 'T', titleConfidence: 1, continues: false, tiles: [badges[0]!, badges[1]!].map((badge, i) => ({ count: i + 1, countUncertain: false, badge })) }],
      pitch: PITCH,
      slope: 0,
      splitX: 0
    }
    const out = withMissedTiles(text, img)
    expect(out.groups[0]!.tiles.map((t) => t.count)).toEqual([1, 2, null, null])
    expect(out.groups[0]!.tiles[2]!.badge.x).toBeCloseTo(badges[2]!.x, 5)
  })

  it('fills a gap between two badges', () => {
    const { img, badges } = drawTiles([{ size: 4 }, { size: 8 }, { size: 16 }], PITCH)
    const text: FreightText = {
      elevator: { selected: null, used: null, total: null },
      warehouse: { selected: null, used: null, total: null },
      groups: [{ panel: 'elevator', contractor: null, title: 'T', titleConfidence: 1, continues: false, tiles: [badges[0]!, badges[2]!].map((badge) => ({ count: 1, countUncertain: false, badge })) }],
      pitch: PITCH,
      slope: 0,
      splitX: img.width
    }
    expect(withMissedTiles(text, img).groups[0]!.tiles.map((t) => t.count)).toEqual([1, null, 1])
  })
})

describe('panel images', () => {
  it('scales a region and stretches a dim one', () => {
    const { img } = drawTiles([{ size: 8 }])
    const larger = scaleRegion(img, { x: 0, y: 0, w: 50, h: 40 }, 2)
    expect([larger.width, larger.height]).toEqual([100, 80])
    const dim = { ...img, data: img.data.map((v, i) => (i % 4 === 3 ? v : Math.round(v / 2))) }
    expect(greyLevels(dim).hi).toBeLessThan(100)
    expect(greyLevels(stretchContrast(dim)).hi).toBeGreaterThan(250)
  })
})
