import { describe, expect, it } from 'vitest'
import { AI_MAX_BYTES, AI_MAX_LONG_SIDE, fitForAi, type ImageCodec } from '../../../src/main/reader/aiImage'
import { ReaderFailed } from '../../../src/main/reader/engine'

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47]
const JPEG_MAGIC = [0xff, 0xd8, 0xff]
const MB = 1024 * 1024

/**
 * A codec over synthetic buffers: an "image" is a byte array that starts with its format's magic bytes and whose
 * size the codec remembers. Encoded sizes are `bytesPerPixel` times the pixel count.
 */
function fakeCodec(pngBytesPerPixel: number, jpegBytesPerPixel: number) {
  const dims = new WeakMap<Uint8Array, { width: number; height: number }>()
  const encode = (magic: number[], width: number, height: number, bpp: number): Uint8Array => {
    const out = new Uint8Array(Math.max(magic.length, Math.round(width * height * bpp)))
    out.set(magic)
    dims.set(out, { width, height })
    return out
  }
  const calls: string[] = []
  const codec: ImageCodec = {
    size: (img) => dims.get(img)!,
    resize: (img, width, height) => {
      calls.push(`resize ${width}x${height}`)
      return encode(PNG_MAGIC, width, height, pngBytesPerPixel)
    },
    jpeg: (img, quality) => {
      const { width, height } = dims.get(img)!
      calls.push(`jpeg ${width}x${height} q${quality}`)
      return encode(JPEG_MAGIC, width, height, jpegBytesPerPixel)
    }
  }
  return { codec, calls, png: (width: number, height: number) => encode(PNG_MAGIC, width, height, pngBytesPerPixel), dims }
}

describe('fitForAi', () => {
  it('keeps a small contract crop as it is', () => {
    const { codec, calls, png } = fakeCodec(1, 0.2)
    const crop = png(900, 700)
    expect(fitForAi(crop, codec)).toBe(crop)
    expect(calls).toEqual([])
  })

  it('downscales so the long side is at most 2576 px', () => {
    const { codec, calls, png, dims } = fakeCodec(0.1, 0.05)
    const out = fitForAi(png(5120, 2880), codec)
    expect(calls).toEqual(['resize 2576x1449'])
    expect(dims.get(out)).toEqual({ width: 2576, height: 1449 })
    expect(Math.max(dims.get(out)!.width, dims.get(out)!.height)).toBeLessThanOrEqual(AI_MAX_LONG_SIDE)
    const tall = fitForAi(png(1000, 4000), codec)
    expect(dims.get(tall)).toEqual({ width: 644, height: 2576 })
  })

  it('re-encodes a PNG over the size limit as JPEG at quality 85', () => {
    // a synthetic 6 MB PNG of a 2000 x 1500 crop
    const { codec, calls, png } = fakeCodec((6 * MB) / (2000 * 1500), 0.5)
    const big = png(2000, 1500)
    expect(big.length).toBeGreaterThan(5 * MB)
    const out = fitForAi(big, codec)
    expect(calls).toEqual(['jpeg 2000x1500 q85'])
    expect([...out.subarray(0, 3)]).toEqual(JPEG_MAGIC)
    expect(out.length).toBeLessThanOrEqual(AI_MAX_BYTES)
  })

  it('keeps the base64 the provider receives under 5 MB', () => {
    expect(Math.ceil(AI_MAX_BYTES / 3) * 4).toBeLessThan(5 * MB)
  })

  it('downscales further while the JPEG is still too big', () => {
    const { codec, calls, png } = fakeCodec(3, 1.5)
    const out = fitForAi(png(2400, 1800), codec)
    expect(out.length).toBeLessThanOrEqual(AI_MAX_BYTES)
    expect([...out.subarray(0, 3)]).toEqual(JPEG_MAGIC)
    expect(calls[0]).toBe('jpeg 2400x1800 q85')
    expect(calls[1]).toBe('resize 1800x1350')
  })

  it('gives up with ReaderFailed rather than send an image that is too big', () => {
    const { codec, png } = fakeCodec(4, 4)
    const codecHuge: ImageCodec = { ...codec, jpeg: () => new Uint8Array(6 * MB), resize: () => new Uint8Array(6 * MB) }
    expect(() => fitForAi(png(2000, 1500), { ...codecHuge, size: () => ({ width: 2000, height: 1500 }) })).toThrow(ReaderFailed)
  })
})
