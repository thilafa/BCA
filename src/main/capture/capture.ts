// Adapted from SuperCargo (MIT) — src/main/capture.ts (game-window capture, display fallback, preview/crop helpers)
import { app, desktopCapturer, nativeImage, screen, type NativeImage } from 'electron'
import { CAPTURE_BLACK_FRAME, CAPTURE_WINDOW_NOT_FOUND, type CaptureSettings } from '../../shared/protocol'
import { cropRect, displayKey, isMostlyBlack } from './cropMath'

const GAME_WINDOW = /star\s*citizen/i
const PREVIEW_MAX_WIDTH = 1920

type Frame = { image: NativeImage } | { error: string }

const isBlack = (img: NativeImage): boolean => {
  const { width, height } = img.getSize()
  return isMostlyBlack(img.toBitmap(), width, height)
}

function resolveDisplay(displayId: string): Electron.Display | null {
  return screen.getAllDisplays().find((d) => displayKey(d.bounds) === displayId || String(d.id) === displayId) ?? null
}

/** The game window's own surface, so anything on top of it is not in the shot; null when no such window exists. */
async function windowFrame(): Promise<NativeImage | null> {
  const displays = screen.getAllDisplays()
  const width = Math.max(...displays.map((d) => d.size.width * (d.scaleFactor || 1)))
  const height = Math.max(...displays.map((d) => d.size.height * (d.scaleFactor || 1)))
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: Math.round(width), height: Math.round(height) } })
  const matches = sources.filter((s) => GAME_WINDOW.test(s.name) && !s.thumbnail.isEmpty())
  if (matches.length === 0) return null
  // the biggest match is the game, not a tooltip or child window
  const area = (img: NativeImage): number => img.getSize().width * img.getSize().height
  return matches.reduce((a, b) => (area(b.thumbnail) > area(a.thumbnail) ? b : a)).thumbnail
}

async function displayFrame(displayId: string): Promise<NativeImage | null> {
  const display = resolveDisplay(displayId)
  if (!display) return null
  const scale = display.scaleFactor || 1
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: Math.round(display.size.width * scale), height: Math.round(display.size.height * scale) }
  })
  const match = sources.find((s) => s.display_id === String(display.id))
  return match && !match.thumbnail.isEmpty() ? match.thumbnail : null
}

/**
 * Development hook: with BCA_TEST_CAPTURE set to a PNG path in an unpackaged build, capture returns that
 * image instead of grabbing the screen, so the capture pipeline can be exercised without the game.
 */
function testFrame(): NativeImage | null {
  const file = process.env['BCA_TEST_CAPTURE']
  if (!file || app.isPackaged) return null
  const img = nativeImage.createFromPath(file)
  return img.isEmpty() ? null : img
}

async function captureFrame(settings: CaptureSettings): Promise<Frame> {
  const test = testFrame()
  if (test) return { image: test }
  const win = await windowFrame()
  if (win) return isBlack(win) ? { error: CAPTURE_BLACK_FRAME } : { image: win }
  if (settings.displayId === null) return { error: CAPTURE_WINDOW_NOT_FOUND }
  const display = await displayFrame(settings.displayId)
  if (!display) return { error: CAPTURE_WINDOW_NOT_FOUND }
  return isBlack(display) ? { error: CAPTURE_BLACK_FRAME } : { image: display }
}

/** The whole frame, scaled down to at most 1920 px wide, as a PNG data URL for calibrating the crop. */
export async function capturePreview(settings: CaptureSettings): Promise<{ dataUrl: string } | { error: string }> {
  const frame = await captureFrame(settings)
  if ('error' in frame) return frame
  const { width } = frame.image.getSize()
  const img = width > PREVIEW_MAX_WIDTH ? frame.image.resize({ width: PREVIEW_MAX_WIDTH, quality: 'good' }) : frame.image
  return { dataUrl: img.toDataURL() }
}

/** The contract region (the configured crop, or the whole frame) as a PNG at native resolution. */
export async function captureContract(settings: { capture: CaptureSettings }): Promise<{ png: Buffer } | { error: string }> {
  const frame = await captureFrame(settings.capture)
  if ('error' in frame) return frame
  const { width, height } = frame.image.getSize()
  return { png: frame.image.crop(cropRect(settings.capture.crop, width, height)).toPNG() }
}
