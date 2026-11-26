import { CanvasTexture, SRGBColorSpace, type Texture } from 'three'

/** a 2:1 canvas, matching the label plane */
const W = 256
const H = 128
const INK = 'rgba(11, 14, 16, 0.85)'
const cache = new Map<string, Texture>()

/**
 * A box's size ("32", "16", ...) as dark ink on a transparent 2:1 card, drawn once per text and shared
 * by every box of that size. Local font stack only: nothing is fetched at runtime.
 */
export function sizeLabelTexture(text: string): Texture {
  const known = cache.get(text)
  if (known) return known
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const g = canvas.getContext('2d')
  if (g) {
    g.fillStyle = INK
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.font = '700 112px "JetBrains Mono", ui-monospace, monospace'
    g.fillText(text, W / 2, H / 2 + 6)
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  cache.set(text, texture)
  return texture
}
