// Tiles whose count badge OCR missed (Polish 2 §4.2): a dim panel's badges can be too faint to read while its box
// thumbnails are plain. Along each badge row, a box thumbnail one pitch further (or in a gap) is a tile of
// unknown count.
import { thumbnailRegion } from './parse'
import { thumbFeatures } from './thumb'
import type { Bitmap, FreightText, GroupText, Rect, TileText } from './types'

/** a probe's box must be at least this large (fractions of the pitch) to count as a thumbnail */
const MIN_BOX_WIDTH = 0.25
const MIN_BOX_HEIGHT = 0.12

const shifted = (r: Rect, dx: number, slope: number): Rect => ({ ...r, x: r.x + dx, y: r.y + dx * slope })

/** The rows of a group's tiles (consecutive tiles on one level, along the slope). */
function rowsOf(tiles: TileText[], slope: number): TileText[][] {
  const rows: TileText[][] = []
  for (const t of tiles) {
    const row = rows[rows.length - 1]
    const last = row?.[row.length - 1]
    const level = (r: Rect): number => r.y + r.h / 2 - slope * r.x
    if (row && last && t.badge.x > last.badge.x && Math.abs(level(t.badge) - level(last.badge)) < 0.6 * Math.max(t.badge.h, last.badge.h)) row.push(t)
    else rows.push([t])
  }
  return rows
}

/**
 * `text` with the tiles OCR missed: in each row, a gap of a whole pitch or more between two badges, and the
 * positions past the row's ends, are probed for a box thumbnail; each found is a tile of unknown count. A row
 * end is probed one pitch at a time until no box is found or the panel ends.
 */
export function withMissedTiles(text: FreightText, img: Bitmap): FreightText {
  const pitch = text.pitch
  if (pitch === null || pitch <= 0) return text
  const found = (badge: Rect, left: number, rightEdge: number): boolean => {
    const region = thumbnailRegion(badge, pitch, img)
    if (region.x < left - 0.05 * pitch || region.x + region.w > rightEdge + 0.05 * pitch) return false
    const f = thumbFeatures(img, region, pitch, text.slope)
    return f !== null && f.width >= MIN_BOX_WIDTH && f.height >= MIN_BOX_HEIGHT
  }
  const missing = (badge: Rect): TileText => ({ count: null, countUncertain: true, badge })
  const groups = text.groups.map((g): GroupText => {
    const left = g.panel === 'elevator' ? 0 : text.splitX
    const rightEdge = g.panel === 'elevator' ? text.splitX : img.width
    const tiles = rowsOf(g.tiles, text.slope).flatMap((row) => {
      const out: TileText[] = []
      // before the first badge
      const before: TileText[] = []
      for (let k = 1; ; k++) {
        const badge = shifted(row[0]!.badge, -k * pitch, text.slope)
        if (!found(badge, left, rightEdge)) break
        before.unshift(missing(badge))
      }
      out.push(...before)
      row.forEach((t, i) => {
        out.push(t)
        const next = row[i + 1]
        if (!next) return
        const between = Math.round((next.badge.x - t.badge.x) / pitch) - 1
        for (let k = 1; k <= between; k++) {
          const badge = shifted(t.badge, k * pitch, text.slope)
          if (found(badge, left, rightEdge)) out.push(missing(badge))
        }
      })
      for (let k = 1; ; k++) {
        const badge = shifted(row[row.length - 1]!.badge, k * pitch, text.slope)
        if (!found(badge, left, rightEdge)) break
        out.push(missing(badge))
      }
      return out
    })
    return { ...g, tiles }
  })
  return { ...text, groups }
}
