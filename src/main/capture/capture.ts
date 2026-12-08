// Adapted from SuperCargo (MIT) — src/main/capture.ts (game-window capture, display fallback, preview/crop helpers)
import { app, desktopCapturer, nativeImage, screen, type NativeImage } from 'electron'
import { CAPTURE_NO_CROP, type CaptureCrop, type CaptureSettings } from '../../shared/protocol'
import type { CrashDetail } from '../crashLog'
import { cropRect, displayKey, isMostlyBlack, type PixelRect } from './cropMath'
import { chooseFrame, displayRectOf, type WindowSource } from './frameChoice'
import { loadWin32GameWindow, type GameWindowRect } from './gameWindow'

/** writes one line to userData/logs/main.log (the crash log); a capture logs only which case happened */
export type CaptureLog = (event: string, detail: CrashDetail) => void
const noLog: CaptureLog = () => {}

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

/**
 * The captured windows (their own surfaces, so anything on top of the game is not in the shot). Only the one titled
 * exactly "Star Citizen" is ever taken (frameChoice); a browser tab or chat window about the game never is.
 */
async function windowSources(): Promise<WindowSource<NativeImage>[]> {
  const displays = screen.getAllDisplays()
  const width = Math.max(...displays.map((d) => d.size.width * (d.scaleFactor || 1)))
  const height = Math.max(...displays.map((d) => d.size.height * (d.scaleFactor || 1)))
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: Math.round(width), height: Math.round(height) } })
  return sources.map((s) => {
    const size = s.thumbnail.getSize()
    return { name: s.name, image: s.thumbnail, empty: s.thumbnail.isEmpty(), area: size.width * size.height }
  })
}

/** A whole display's frame at its native resolution; null when it cannot be captured. */
async function wholeDisplay(display: Electron.Display): Promise<NativeImage | null> {
  const scale = display.scaleFactor || 1
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: Math.round(display.size.width * scale), height: Math.round(display.size.height * scale) }
  })
  const match = sources.find((s) => s.display_id === String(display.id))
  return match && !match.thumbnail.isEmpty() ? match.thumbnail : null
}

async function displayFrame(displayId: string): Promise<NativeImage | null> {
  const display = resolveDisplay(displayId)
  return display ? wholeDisplay(display) : null
}

/** The display the game window (a DIP rect) is on, cut to the window: the frame the window capture would have given. */
async function gameDisplayFrame(win: PixelRect): Promise<NativeImage | null> {
  const display = screen.getDisplayMatching(win)
  const frame = await wholeDisplay(display)
  if (!frame) return null
  const rect = displayRectOf(win, display, frame.getSize())
  return rect ? frame.crop(rect) : null
}

/** the Win32 window lookup, loaded once; null when it cannot be (not Windows, koffi missing) */
let lookup: GameWindowRect | null | undefined
function gameWindowRect(): PixelRect | null {
  if (lookup === undefined) {
    try {
      lookup = loadWin32GameWindow()
    } catch {
      lookup = null
    }
  }
  let physical: PixelRect | null = null
  try {
    physical = lookup?.() ?? null
  } catch {
    // a failed Win32 call is no window: the capture says STAR CITIZEN WINDOW NOT FOUND
    physical = null
  }
  // the window lookup answers in physical pixels; Electron's displays are in DIP
  return physical && process.platform === 'win32' ? screen.screenToDipRect(null, physical) : physical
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

async function captureFrame(settings: CaptureSettings, log: CaptureLog): Promise<Frame> {
  const test = testFrame()
  if (test) return { image: test }
  return chooseFrame<NativeImage>(settings.displayId, {
    windowSources,
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    gameWindowRect,
    displayAt: gameDisplayFrame,
    configuredDisplay: displayFrame,
    isBlack,
    log
  })
}

/** The whole frame, scaled down to at most 1920 px wide, as a JPEG data URL for calibrating the crop. */
export async function capturePreview(settings: CaptureSettings, log: CaptureLog = noLog): Promise<{ dataUrl: string } | { error: string }> {
  const frame = await captureFrame(settings, log)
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
export async function captureCrops(
  settings: { capture: CaptureSettings },
  log: CaptureLog = noLog
): Promise<{ contract: Buffer | null; freight: Buffer | null } | { error: string }> {
  const { crop, freightCrop } = settings.capture
  if (crop === null && freightCrop === null) return { error: CAPTURE_NO_CROP }
  const frame = await captureFrame(settings.capture, log)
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
