import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(__dirname, '../..')
const read = (p: string): Buffer => readFileSync(resolve(ROOT, p))
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
/** width and height from a PNG's IHDR chunk */
const pngSize = (png: Buffer): [number, number] => [png.readUInt32BE(16), png.readUInt32BE(20)]

describe('electron-builder.yml', () => {
  // a Windows checkout may have CRLF line ends
  const config = read('electron-builder.yml').toString('utf8').replace(/\r\n/g, '\n')

  it('builds the per-user BCA installer from the built app, publishing nowhere by itself', () => {
    expect(config).toMatch(/^appId: io\.github\.thilafa\.bca$/m)
    expect(config).toMatch(/^productName: BCA$/m)
    expect(config).toMatch(/^directories:\n {2}output: dist$/m)
    expect(config).toMatch(/^ {2}oneClick: false$/m)
    expect(config).toMatch(/^ {2}perMachine: false$/m)
    expect(config).toMatch(/^ {2}allowToChangeInstallationDirectory: true$/m)
    expect(config).toContain('artifactName: BCA-Setup-${version}.${ext}')
    expect(config).toMatch(/^publish:\n {2}provider: github\n {2}owner: thilafa\n {2}repo: BCA$/m)
    const pkg = JSON.parse(read('package.json').toString('utf8')) as { scripts: Record<string, string> }
    expect(pkg.scripts['dist']).toBe('electron-vite build && electron-builder --win --publish never')
    expect(pkg.scripts['dist:dir']).toMatch(/--dir/)
    expect(pkg.scripts['dist:dir']).toMatch(/--publish never/)
  })

  it('ships the reference data (bodies included) and the OCR models next to app.asar', () => {
    expect(config).toMatch(/- from: data\/reference\n {4}to: data\/reference/)
    expect(config).toMatch(/- from: resources\/ocr\n {4}to: ocr/)
    for (const f of ['bodies.json', 'body-parents.json', 'locations.json', 'ships.json', 'commodities.json', 'cargo-grids.json', 'grid-faces.json'])
      expect(existsSync(resolve(ROOT, 'data/reference', f)), f).toBe(true)
  })

  it('unpacks the onnxruntime native files and leaves out every platform but win32/x64', () => {
    expect(config).toMatch(/^asarUnpack:\n {2}- node_modules\/onnxruntime-node\/bin\/\*\*$/m)
    expect(config).toContain("- '!node_modules/onnxruntime-node/bin/napi-v*/{darwin,linux}/**'")
    expect(config).toContain("- '!node_modules/onnxruntime-node/bin/napi-v*/win32/arm64/**'")
  })
})

describe('app icon', () => {
  it('build/icon.ico holds 256, 128, 64, 48, 32 and 16 px images', () => {
    const ico = read('build/icon.ico')
    expect([ico.readUInt16LE(0), ico.readUInt16LE(2)]).toEqual([0, 1]) // reserved, type icon
    const count = ico.readUInt16LE(4)
    const sizes: number[] = []
    for (let i = 0; i < count; i++) {
      const entry = 6 + i * 16
      const size = ico[entry] === 0 ? 256 : ico[entry]!
      expect(ico[entry + 1] === 0 ? 256 : ico[entry + 1]).toBe(size) // square
      const bytes = ico.readUInt32LE(entry + 8)
      const offset = ico.readUInt32LE(entry + 12)
      expect(offset + bytes).toBeLessThanOrEqual(ico.length)
      const image = ico.subarray(offset, offset + bytes)
      if (image.subarray(0, 8).equals(PNG_SIGNATURE)) expect(pngSize(image)).toEqual([size, size])
      else expect([image.readInt32LE(4), image.readInt32LE(8)]).toEqual([size, size * 2]) // BMP: XOR + AND mask height
      sizes.push(size)
    }
    expect(sizes.sort((a, b) => b - a)).toEqual([256, 128, 64, 48, 32, 16])
  })

  it('the web manifest PNG icons are 192 and 512 px', () => {
    for (const size of [192, 512]) {
      const png = read(`src/client/public/icon-${size}.png`)
      expect(png.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true)
      expect(pngSize(png)).toEqual([size, size])
    }
  })
})
