import { CanvasTexture, SRGBColorSpace, type Texture } from 'three'

/** a 2:1 canvas, matching the label plane */
const W = 256
const H = 128
const INK = 'rgba(11, 14, 16, 0.85)'
/** the mark's and the size's type sizes (px on the canvas): the mark reads first, the size beside it */
const MARK_PX = 104
const SIZE_PX = 60
/** between the mark and the size */
const GAP = 12
/** kept clear at the card's left and right edges */
const MARGIN = 4
/** the shared baseline: the mark's capitals sit centred on the card */
const BASELINE = 102
const cache = new Map<string, Texture>()

const font = (px: number): string => `700 ${px}px "JetBrains Mono", ui-monospace, monospace`

/**
 * A box's top label: its cargo mark ("PI") large and its size ("32", "16", ...) smaller at its right, on one
 * baseline, as dark ink on a transparent 2:1 card. Drawn once per mark and size and shared by every such box.
 * Local font stack only: nothing is fetched at runtime.
 */
export function boxLabelTexture(mark: string, size: string): Texture {
  const key = `${mark}|${size}`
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
    const widthAt = (text: string, px: number): number => {
      g.font = font(px)
      return g.measureText(text).width
    }
    // a wider fallback face must not push the size off the card: both shrink together
    const natural = widthAt(mark, MARK_PX) + GAP + widthAt(size, SIZE_PX)
    const fit = Math.min(1, (W - 2 * MARGIN) / natural)
    const markPx = Math.floor(MARK_PX * fit)
    const sizePx = Math.floor(SIZE_PX * fit)
    const markWidth = widthAt(mark, markPx)
    const left = (W - (markWidth + GAP + widthAt(size, sizePx))) / 2
    g.font = font(markPx)
    g.fillText(mark, left, BASELINE)
    g.font = font(sizePx)
    g.fillText(size, left + markWidth + GAP, BASELINE)
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  cache.set(key, texture)
  return texture
}
