// Renders the app icon — a cargo crate in HUD corner brackets on a chamfered gunmetal plate — into build/icon.ico
// (256, 128, 64, 48, 32 and 16 px; the installer and the window) and the web manifest's PNG icons
// (src/client/public/icon-192.png, icon-512.png). The master artwork is src/client/public/icon.svg; at 16 and 32 px
// its strokes would blur, so those two sizes come from hand-hinted redraws of the same composition, 1 unit = 1 px:
// build/icon-16.svg is pixel art, build/icon-32.svg snaps the brackets and vertical edges to the pixel grid. Electron rasterizes the SVGs in a hidden window, so the script
// needs no image library. The outputs are committed; run it again after changing any of the SVGs.
//
// Usage: npm run gen:icon   (electron scripts/gen-icon.mjs)
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow } from 'electron'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MASTER = 'src/client/public/icon.svg'
/** Sizes drawn from their own hinted SVG instead of the master. */
const HINTED = { 16: 'build/icon-16.svg', 32: 'build/icon-32.svg' }
const ICO_SIZES = [256, 128, 64, 48, 32, 16]
const MANIFEST_SIZES = [192, 512]

/** The icon drawn at `size` px: PNG bytes and RGBA pixels, rows top to bottom. */
async function render(win, size) {
  const source = readFileSync(join(ROOT, HINTED[size] ?? MASTER), 'utf8')
  const svg = source.replace('<svg ', `<svg width="${size}" height="${size}" `)
  const src = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
  const { png, rgba } = await win.webContents.executeJavaScript(`(async () => {
    const img = new Image()
    img.src = ${JSON.stringify(src)}
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = ${size}
    const g = canvas.getContext('2d')
    g.imageSmoothingQuality = 'high'
    g.drawImage(img, 0, 0, ${size}, ${size})
    return { png: canvas.toDataURL('image/png'), rgba: Array.from(g.getImageData(0, 0, ${size}, ${size}).data) }
  })()`)
  return { png: Buffer.from(png.slice(png.indexOf(',') + 1), 'base64'), rgba: Uint8Array.from(rgba) }
}

/** A 32-bit ICO bitmap: BITMAPINFOHEADER (double height for the AND mask), BGRA rows bottom up, an empty mask. */
function bmpEntry(size, rgba) {
  const maskRow = Math.ceil(size / 32) * 4
  const header = Buffer.alloc(40)
  header.writeUInt32LE(40, 0)
  header.writeInt32LE(size, 4)
  header.writeInt32LE(size * 2, 8)
  header.writeUInt16LE(1, 12) // planes
  header.writeUInt16LE(32, 14) // bits per pixel
  header.writeUInt32LE(size * size * 4 + maskRow * size, 20)
  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4
      const to = ((size - 1 - y) * size + x) * 4
      pixels[to] = rgba[from + 2]
      pixels[to + 1] = rgba[from + 1]
      pixels[to + 2] = rgba[from]
      pixels[to + 3] = rgba[from + 3]
    }
  return Buffer.concat([header, pixels, Buffer.alloc(maskRow * size)])
}

/** An ICO file: the 256 px image as PNG, the smaller ones as bitmaps (read by every Windows icon consumer). */
function ico(images) {
  const dir = Buffer.alloc(6 + images.length * 16)
  dir.writeUInt16LE(0, 0)
  dir.writeUInt16LE(1, 2)
  dir.writeUInt16LE(images.length, 4)
  let offset = dir.length
  images.forEach(({ size, data }, i) => {
    const e = 6 + i * 16
    dir[e] = size === 256 ? 0 : size
    dir[e + 1] = size === 256 ? 0 : size
    dir.writeUInt16LE(1, e + 4) // planes
    dir.writeUInt16LE(32, e + 6) // bits per pixel
    dir.writeUInt32LE(data.length, e + 8)
    dir.writeUInt32LE(offset, e + 12)
    offset += data.length
  })
  return Buffer.concat([dir, ...images.map((i) => i.data)])
}

async function main() {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } })
  try {
    await win.loadURL('data:text/html;charset=utf-8,<!doctype html><title>icon</title>')
    const images = []
    for (const size of ICO_SIZES) {
      const { png, rgba } = await render(win, size)
      images.push({ size, data: size === 256 ? png : bmpEntry(size, rgba) })
    }
    writeFileSync(join(ROOT, 'build/icon.ico'), ico(images))
    console.log('wrote build/icon.ico')
    for (const size of MANIFEST_SIZES) {
      writeFileSync(join(ROOT, `src/client/public/icon-${size}.png`), (await render(win, size)).png)
      console.log(`wrote src/client/public/icon-${size}.png`)
    }
  } finally {
    win.destroy()
  }
}

app.disableHardwareAcceleration()
// no top-level await: Electron emits "ready" only after the entry module has finished evaluating
app
  .whenReady()
  .then(main)
  .catch((e) => {
    console.error('gen-icon failed:', e)
    process.exitCode = 1
  })
  .finally(() => app.quit())
