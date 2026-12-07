import { CanvasTexture, SRGBColorSpace, type Texture } from 'three'

/** a 2:1 canvas, matching the label plane */
const W = 256
const H = 128
const INK = 'rgba(11, 14, 16, 0.85)'
/** the mark's type size (px on the canvas): its capitals take most of the card's height */
const MARK_PX = 148
/** kept clear at the card's left and right edges */
const MARGIN = 4
/** the baseline at full size: the mark's capitals sit centred on the card */
const BASELINE = 118
/** the plate behind the mark: this much of an em past each end of the text, and this many ems tall */
const PLATE_PAD = 0.15
const PLATE_HEIGHT = 0.95
const cache = new Map<string, Texture>()

const font = (px: number): string => `700 ${px}px "JetBrains Mono", ui-monospace, monospace`

/**
 * A box's mark label: its cargo mark ("PI") alone, centred and as large as the card takes, as dark ink on a 2:1 card.
 * No size: the box's shape tells it. Local font stack only: nothing is fetched at runtime.
 * plate: a #rrggbb drawn as a rectangle behind the mark (mockup hold2.html: text width + 0.3 em, 0.95 em tall,
 * centred), so seams crossing the face never cut through the mark; absent: today's transparent card.
 * Cached per mark and plate, and shared by every box that wears that pair.
 */
export function markLabelTexture(mark: string, plate?: string): Texture {
  const key = plate === undefined ? mark : `${mark}|${plate}`
  const known = cache.get(key)
  if (known) return known
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const g = canvas.getContext('2d')
  if (g) {
    g.fillStyle = INK
    g.textAlign = 'left'
    g.textBaseline = 'alphabetic'
    const widthAt = (px: number): number => {
      g.font = font(px)
      return g.measureText(mark).width
    }
    // a wider fallback face must not push the mark off the card: it shrinks to fit, still centred
    const fit = Math.min(1, (W - 2 * MARGIN) / widthAt(MARK_PX))
    const px = Math.floor(MARK_PX * fit)
    const width = widthAt(px)
    if (plate !== undefined) {
      g.fillStyle = plate
      g.fillRect((W - width) / 2 - PLATE_PAD * px, (H - PLATE_HEIGHT * px) / 2, width + 2 * PLATE_PAD * px, PLATE_HEIGHT * px)
      g.fillStyle = INK
    }
    g.fillText(mark, (W - width) / 2, H / 2 + (BASELINE - H / 2) * fit)
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  cache.set(key, texture)
  return texture
}
