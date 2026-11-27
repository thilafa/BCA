// A tile's box thumbnail as numbers (Polish 2 §4.3): where the box is in its tile, its proportions, how detailed
// it is, and a small normalized grey picture of it. Pure and deterministic, so synthetic tiles can test it.
import type { Bitmap, Rect } from './types'

/** The grey picture's size: wide, as boxes are. */
export const LOOK_W = 12
export const LOOK_H = 6

export interface ThumbFeatures {
  /** the box, in pixels of the image */
  box: Rect
  /** width / height, the height corrected for the row's tilt */
  aspect: number
  /** width and height as fractions of the tile pitch; the height without what the tilt adds to the box's bounds */
  width: number
  height: number
  /** mean edge strength inside the box, relative to the box's contrast with its tile */
  detail: number
  /** how much brighter than its tile the box is (grey levels): a dim panel's boxes are faint and measured worse */
  contrast: number
  /** the box resampled to LOOK_W × LOOK_H grey values, normalized to mean 0 and deviation 1, row by row */
  look: number[]
}

/** The grey value (0..255) of a BGRA pixel. */
const grey = (img: Bitmap, x: number, y: number): number => {
  const i = (y * img.width + x) * 4
  return 0.114 * img.data[i]! + 0.587 * img.data[i + 1]! + 0.299 * img.data[i + 2]!
}

/** `region` of `img` resized by `scale` (bilinear), as a new bitmap: the OCR's second look at a panel. */
export function scaleRegion(img: Bitmap, region: Rect, scale: number): Bitmap {
  const width = Math.max(1, Math.round(region.w * scale))
  const height = Math.max(1, Math.round(region.h * scale))
  const data = new Uint8Array(width * height * 4)
  const clampX = (x: number): number => Math.min(img.width - 1, Math.max(0, x))
  const clampY = (y: number): number => Math.min(img.height - 1, Math.max(0, y))
  for (let y = 0; y < height; y++) {
    const sy = clampY(region.y + (y + 0.5) / scale - 0.5)
    const y0 = Math.floor(sy)
    const y1 = clampY(y0 + 1)
    const ay = sy - y0
    for (let x = 0; x < width; x++) {
      const sx = clampX(region.x + (x + 0.5) / scale - 0.5)
      const x0 = Math.floor(sx)
      const x1 = clampX(x0 + 1)
      const ax = sx - x0
      for (let c = 0; c < 4; c++) {
        const at = (px: number, py: number): number => img.data[(py * img.width + px) * 4 + c]!
        const top = at(x0, y0) * (1 - ax) + at(x1, y0) * ax
        const bottom = at(x0, y1) * (1 - ax) + at(x1, y1) * ax
        data[(y * width + x) * 4 + c] = Math.round(top * (1 - ay) + bottom * ay)
      }
    }
  }
  return { width, height, data }
}

/**
 * The run of indices (gaps of up to `gap` allowed) whose counts pass `min`, with the most mass: the box, not a
 * thin tile border or a stray icon beside it.
 */
function heaviestRun(counts: number[], min: number, gap: number): { from: number; to: number } | null {
  let best: { from: number; to: number; mass: number } | null = null
  let i = 0
  while (i < counts.length) {
    if (counts[i]! < min) {
      i++
      continue
    }
    const from = i
    let to = i
    let mass = 0
    let j = i
    while (j < counts.length && j - to <= gap + 1) {
      if (counts[j]! >= min) {
        to = j
        mass += counts[j]!
      }
      j++
    }
    if (!best || mass > best.mass) best = { from, to, mass }
    i = to + 1
  }
  return best && best.to - best.from >= 2 ? { from: best.from, to: best.to } : null
}

const percentile = (sorted: number[], p: number): number => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!

/**
 * The box in a tile's thumbnail region: pixels clearly brighter than the tile's background, and of them the
 * heaviest run of rows, then of columns, then of rows again within those columns (so thin tile borders and
 * the info icon drop out). A tilted box's bounds are taller than the box by about |slope| × its width; that
 * is taken off its height. Null when the region holds no clear box.
 */
export function thumbFeatures(img: Bitmap, region: Rect, pitch: number, slope = 0): ThumbFeatures | null {
  const x0 = Math.max(0, Math.floor(region.x))
  const y0 = Math.max(0, Math.floor(region.y))
  const x1 = Math.min(img.width, Math.ceil(region.x + region.w))
  const y1 = Math.min(img.height, Math.ceil(region.y + region.h))
  const w = x1 - x0
  const h = y1 - y0
  if (w < 4 || h < 4 || pitch <= 0) return null
  const lum = new Float64Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) lum[y * w + x] = grey(img, x0 + x, y0 + y)
  const sorted = Array.from(lum).sort((a, b) => a - b)
  // a large box (8 SCU) fills half its tile: the background is a low percentile, not the median
  const background = percentile(sorted, 0.2)
  const contrast = percentile(sorted, 0.97) - background
  if (contrast < 15) return null
  const threshold = background + Math.max(12, 0.35 * contrast)
  const bright = (x: number, y: number): boolean => lum[y * w + x]! > threshold

  const rowsIn = (cx0: number, cx1: number): number[] =>
    Array.from({ length: h }, (_, y) => {
      let n = 0
      for (let x = cx0; x <= cx1; x++) if (bright(x, y)) n++
      return n
    })
  const colsIn = (ry0: number, ry1: number): number[] =>
    Array.from({ length: w }, (_, x) => {
      let n = 0
      for (let y = ry0; y <= ry1; y++) if (bright(x, y)) n++
      return n
    })
  const run = (counts: number[]): { from: number; to: number } | null => heaviestRun(counts, Math.max(2, 0.12 * Math.max(...counts)), 2)

  const rows0 = run(rowsIn(0, w - 1))
  if (!rows0) return null
  const cols = run(colsIn(rows0.from, rows0.to))
  if (!cols) return null
  const rows = run(rowsIn(cols.from, cols.to))
  if (!rows) return null

  const bw = cols.to - cols.from + 1
  const bh = rows.to - rows.from + 1
  let edges = 0
  let n = 0
  for (let y = rows.from; y < rows.to; y++) {
    for (let x = cols.from; x < cols.to; x++) {
      const v = lum[y * w + x]!
      edges += Math.abs(lum[y * w + x + 1]! - v) + Math.abs(lum[(y + 1) * w + x]! - v)
      n++
    }
  }

  const look: number[] = []
  for (let gy = 0; gy < LOOK_H; gy++) {
    for (let gx = 0; gx < LOOK_W; gx++) {
      const ax = cols.from + Math.floor((gx * bw) / LOOK_W)
      const bx = cols.from + Math.max(Math.floor(((gx + 1) * bw) / LOOK_W), Math.floor((gx * bw) / LOOK_W) + 1)
      const ay = rows.from + Math.floor((gy * bh) / LOOK_H)
      const by = rows.from + Math.max(Math.floor(((gy + 1) * bh) / LOOK_H), Math.floor((gy * bh) / LOOK_H) + 1)
      let sum = 0
      let count = 0
      for (let y = ay; y < Math.min(by, rows.to + 1); y++) {
        for (let x = ax; x < Math.min(bx, cols.to + 1); x++) {
          sum += lum[y * w + x]!
          count++
        }
      }
      look.push(count > 0 ? sum / count : background)
    }
  }
  const mean = look.reduce((a, b) => a + b, 0) / look.length
  const sd = Math.max(1, Math.sqrt(look.reduce((a, b) => a + (b - mean) ** 2, 0) / look.length))

  const upright = Math.max(1, bh - Math.abs(slope) * bw)
  return {
    box: { x: x0 + cols.from, y: y0 + rows.from, w: bw, h: bh },
    aspect: bw / upright,
    width: bw / pitch,
    height: upright / pitch,
    detail: n > 0 ? edges / n / contrast : 0,
    contrast,
    look: look.map((v) => (v - mean) / sd)
  }
}

/** A panel whose brightest 0.5 % is below this grey level is dim (inactive): its faint badges need stretching. */
export const DIM_LEVEL = 150

/** The grey levels at the darkest 5 % and the brightest 0.5 % of a bitmap. */
export function greyLevels(img: Bitmap): { lo: number; hi: number } {
  const n = img.width * img.height
  if (n === 0) return { lo: 0, hi: 255 }
  const greys: number[] = new Array<number>(n)
  for (let i = 0; i < n; i++) greys[i] = 0.114 * img.data[i * 4]! + 0.587 * img.data[i * 4 + 1]! + 0.299 * img.data[i * 4 + 2]!
  greys.sort((a, b) => a - b)
  return { lo: percentile(greys, 0.05), hi: percentile(greys, 0.995) }
}

/** `img` with its levels stretched (all channels alike) from greyLevels to black and white, as a new bitmap. */
export function stretchContrast(img: Bitmap, { lo, hi }: { lo: number; hi: number } = greyLevels(img)): Bitmap {
  const span = Math.max(1, hi - lo)
  const data = new Uint8Array(img.data.length)
  for (let i = 0; i < img.data.length; i++) {
    data[i] = i % 4 === 3 ? img.data[i]! : Math.max(0, Math.min(255, Math.round(((img.data[i]! - lo) * 255) / span)))
  }
  return { width: img.width, height: img.height, data }
}
