// Fits a contract crop to what the AI providers accept before it is sent: a bounded long side and size.
import { ReaderFailed } from './engine'

/** Longer sides are downsampled by the provider anyway (Claude: 2576 px), so they only cost upload and tokens. */
export const AI_MAX_LONG_SIDE = 2576
/** The provider caps an image at 5 MB; the bytes are kept under 3/4 of that so even the base64 text stays under it. */
export const AI_MAX_BYTES = (5 * 1024 * 1024 * 3) / 4 - 1024
export const AI_JPEG_QUALITY = 85
/** each further try scales the image by this much */
const SHRINK = 0.75
const MAX_SHRINKS = 4

/** The image operations fitForAi needs; the main process uses Electron's nativeImage, tests a fake. */
export interface ImageCodec {
  size(image: Uint8Array): { width: number; height: number }
  /** `image` scaled to width x height, as PNG */
  resize(image: Uint8Array, width: number, height: number): Uint8Array
  /** `image` as JPEG */
  jpeg(image: Uint8Array, quality: number): Uint8Array
}

/**
 * The crop as it may be sent to an AI provider: downscaled so the long side is at most AI_MAX_LONG_SIDE, then,
 * if the PNG is over AI_MAX_BYTES, re-encoded as JPEG (quality 85) and scaled down further until it fits.
 * Throws ReaderFailed when it cannot be made small enough (the read then goes to OCR).
 */
export function fitForAi(png: Uint8Array, codec: ImageCodec): Uint8Array {
  const original = codec.size(png)
  let { width, height } = original
  let image = png
  const scaleTo = (factor: number): void => {
    width = Math.max(1, Math.round(original.width * factor))
    height = Math.max(1, Math.round(original.height * factor))
    image = codec.resize(png, width, height)
  }
  let factor = Math.min(1, AI_MAX_LONG_SIDE / Math.max(original.width, original.height))
  if (factor < 1) scaleTo(factor)
  if (image.length <= AI_MAX_BYTES) return image
  for (let shrinks = 0; ; shrinks++) {
    const jpeg = codec.jpeg(image, AI_JPEG_QUALITY)
    if (jpeg.length <= AI_MAX_BYTES) return jpeg
    if (shrinks === MAX_SHRINKS) throw new ReaderFailed('IMAGE TOO LARGE FOR THE AI')
    factor *= SHRINK
    scaleTo(factor)
  }
}
