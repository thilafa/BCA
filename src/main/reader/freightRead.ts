// A FREIGHT MANAGER terminal read (Polish 2 §4): the panels' text (freightOcr, parse), the tiles OCR missed, and
// each tile's box size from its thumbnail (geometry or the owner's templates).
import { classifyBox, type BoxTemplate } from '../../core/reader/freight/boxSize'
import { parseFreightLines, thumbnailRegion } from '../../core/reader/freight/parse'
import { thumbFeatures, type ThumbFeatures } from '../../core/reader/freight/thumb'
import { withMissedTiles } from '../../core/reader/freight/tiles'
import type { FreightRead, Rect } from '../../core/reader/freight/types'
import { freightLines } from './freightOcr'
import type { Bitmap, LineRecognizer } from './paddle'
import type { OcrLine } from './paddleParse'

/** a header read with less confidence than this is shown amber */
const TITLE_CONFIDENCE = 0.8

const insideAny = (rects: Rect[], r: Rect): boolean => {
  const cx = r.x + r.w / 2
  const cy = r.y + r.h / 2
  return rects.some((d) => cx >= d.x && cx < d.x + d.w && cy >= d.y && cy < d.y + d.h)
}

/**
 * The terminal in `img`, whose first OCR pass gave `first`: its counts, headers and tiles, each tile with its box
 * size and its features (by tile index, for teaching). A tile in a dim panel is never a confident size: its
 * faint thumbnail is measured less well.
 */
export async function readFreightScreen(
  img: Bitmap,
  first: OcrLine[],
  recognize: LineRecognizer,
  templates: readonly BoxTemplate[]
): Promise<{ read: FreightRead; features: (ThumbFeatures | null)[] }> {
  const { lines, dim } = await freightLines(img, first, recognize)
  const text = withMissedTiles(parseFreightLines(lines, img.width), img)
  const features: (ThumbFeatures | null)[] = []
  const groups = text.groups.map((g) => ({
    panel: g.panel,
    contractor: g.contractor,
    title: g.title,
    titleUncertain: g.title === null || g.titleConfidence < TITLE_CONFIDENCE,
    continues: g.continues,
    tiles: g.tiles.map((t) => {
      const index = features.length
      const f = text.pitch === null ? null : thumbFeatures(img, thumbnailRegion(t.badge, text.pitch, img), text.pitch, text.slope)
      features.push(f)
      const guess = f ? classifyBox(f, templates) : null
      return {
        index,
        count: t.count,
        countUncertain: t.countUncertain,
        size: guess?.size ?? null,
        confident: (guess?.confident ?? false) && !insideAny(dim, t.badge),
        source: guess?.source ?? null
      }
    })
  }))
  return { read: { elevator: text.elevator, warehouse: text.warehouse, groups }, features }
}
