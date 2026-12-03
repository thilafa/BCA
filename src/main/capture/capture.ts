// Adapted from SuperCargo (MIT) — src/main/capture.ts (game-window capture, display fallback, preview/crop helpers)
import { app, desktopCapturer, nativeImage, screen, type NativeImage } from 'electron'
import { CAPTURE_BLACK_FRAME, CAPTURE_NO_CROP, CAPTURE_WINDOW_NOT_FOUND, type CaptureCrop, type CaptureSettings } from '../../shared/protocol'
import { cropRect, displayKey, isMostlyBlack, pickGameWindow } from './cropMath'

const PREVIEW_JPEG_QUALITY = 80
const PREVIEW_MAX_WIDTH = 1920

type Frame = { image: NativeImage } | { error: string }

const isBlack = (img: NativeImage): boolean => {
  const { width, height } = img.getSize()
  return isMostlyBlack(img.toBitmap(), width, height)
}

/** The display a saved display id names (its bounds key, or Electron's id); null when none matches. */
export function resolveDisplay(displayId: string): Electron.Display | null {
  return screen.getAllDisplays().find((d) => displayKey(d.bounds) === displayId || String(d.id) === displayId) ?? null
}

/** The game window's own surface, so anything on top of it is not in the shot; null when no such window exists. */
async function windowFrame(): Promise<NativeImage | null> {
  const displays = screen.getAllDisplays()
  const width = Math.max(...displays.map((d) => d.size.width * (d.scaleFactor || 1)))
  const height = Math.max(...displays.map((d) => d.size.height * (d.scaleFactor || 1)))
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: Math.round(width), height: Math.round(height) } })
  // only the window titled exactly "Star Citizen"; a browser tab or chat window about the game never is
  const area = (img: NativeImage): number => img.getSize().width * img.getSize().height
  const game = pickGameWindow(
    sources.filter((s) => !s.thumbnail.isEmpty()),
    (s) => area(s.thumbnail)
  )
  return game?.thumbnail ?? null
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

/** The whole frame, scaled down to at most 1920 px wide, as a JPEG data URL for calibrating the crop. */
export async function capturePreview(settings: CaptureSettings): Promise<{ dataUrl: string } | { error: string }> {
  const frame = await captureFrame(settings)
  if ('error' in frame) return frame
  const { width } = frame.image.getSize()
  const img = width > PREVIEW_MAX_WIDTH ? frame.image.resize({ width: PREVIEW_MAX_WIDTH, quality: 'good' }) : frame.image
  return { dataUrl: `data:image/jpeg;base64,${img.toJPEG(PREVIEW_JPEG_QUALITY).toString('base64')}` }
}

/**
 * The contract region (the configured crop) and the FREIGHT MANAGER terminal's region (the freight crop), cut from
 * one frame, as PNGs at native resolution; null where that crop is not set. Without any crop nothing is captured:
 * the whole frame (chat, other players, the HUD) is never read or sent to an AI provider.
 */
export async function captureCrops(settings: { capture: CaptureSettings }): Promise<{ contract: Buffer | null; freight: Buffer | null } | { error: string }> {
  const { crop, freightCrop } = settings.capture
  if (crop === null && freightCrop === null) return { error: CAPTURE_NO_CROP }
  const frame = await captureFrame(settings.capture)
  if ('error' in frame) return frame
  const { width, height } = frame.image.getSize()
  const cut = (c: CaptureCrop | null): Buffer | null => {
    const rect = c === null ? null : cropRect(c, width, height)
    return rect ? frame.image.crop(rect).toPNG() : null
  }
  const contract = cut(crop)
  const freight = cut(freightCrop)
  return contract === null && freight === null ? { error: CAPTURE_NO_CROP } : { contract, freight }
}
