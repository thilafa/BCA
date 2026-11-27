// Synthetic FREIGHT MANAGER tiles for tests: a dark tile with a lighter box drawn at a size's proportions (see
// SIZE_PROTOTYPES), optionally tilted, textured or framed like a selected tile. No owner pixels.
import { SIZE_PROTOTYPES } from '@core/reader/freight/boxSize'
import type { Bitmap, Rect } from '@core/reader/freight/types'

export interface TileSpec {
  size: number
  /** overrides the size's proportions (fractions of the pitch) */
  width?: number
  height?: number
  /** dy/dx of the drawn box (a terminal seen at an angle) */
  slope?: number
  /** a stripe pattern inside the box: 'plain', 'bands' (horizontal) or 'checks' */
  texture?: 'plain' | 'bands' | 'checks'
  /** a thin light frame around the tile, as on a selected tile */
  framed?: boolean
}

export const BACKGROUND = 40
export const BOX = 170

/** A canvas of `tiles` side by side, `pitch` apart, each with its badge rect (top right of the tile). */
export function drawTiles(tiles: TileSpec[], pitch = 160): { img: Bitmap; badges: Rect[] } {
  const width = Math.round(pitch * tiles.length + 20)
  const height = Math.round(pitch * 1.1)
  const data = new Uint8Array(width * height * 4)
  const set = (x: number, y: number, v: number): void => {
    if (x < 0 || y < 0 || x >= width || y >= height) return
    const i = (y * width + x) * 4
    data[i] = v
    data[i + 1] = v
    data[i + 2] = v
    data[i + 3] = 255
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) set(x, y, BACKGROUND)
  const badges: Rect[] = []
  tiles.forEach((t, k) => {
    const left = 10 + k * pitch
    const badge = { x: left + pitch * 0.82, y: 6, w: pitch * 0.12, h: pitch * 0.09 }
    badges.push(badge)
    const proto = SIZE_PROTOTYPES[t.size]!
    const bw = Math.round((t.width ?? proto.width) * pitch)
    const bh = Math.round((t.height ?? proto.height) * pitch)
    const slope = t.slope ?? 0
    const cx = badge.x + badge.w - 0.45 * pitch
    const top = badge.y + badge.h + 0.12 * pitch
    const x0 = Math.round(cx - bw / 2)
    for (let x = 0; x < bw; x++) {
      const dy = Math.round(slope * x)
      for (let y = 0; y < bh; y++) {
        let v = BOX
        if (t.texture === 'bands' && Math.floor((y / bh) * 6) % 2 === 1) v = BOX - 50
        if (t.texture === 'checks' && (Math.floor((x / bw) * 6) + Math.floor((y / bh) * 3)) % 2 === 1) v = BOX - 50
        set(x0 + x, Math.round(top) + y + dy, v)
      }
    }
    if (t.framed) {
      for (let x = left; x < left + pitch - 4; x++) {
        set(x, Math.round(badge.y + badge.h + 2), 150)
        set(x, Math.round(pitch * 1.05), 150)
      }
      for (let y = Math.round(badge.y + badge.h + 2); y < pitch * 1.05; y++) {
        set(left, y, 150)
        set(left + pitch - 5, y, 150)
      }
    }
  })
  return { img: { width, height, data }, badges }
}
