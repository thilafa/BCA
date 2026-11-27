// Adapted from SuperCargo (MIT) — src/main/capture.ts (isMostlyBlack, displayKey, cropImage rect math)
import type { CaptureCrop } from '../../shared/protocol'

export interface PixelRect {
  x: number
  y: number
  width: number
  height: number
}

const MIN_CROP_PX = 4
const LIT_CHANNEL = 16
const MAX_SAMPLES = 5000

/** A crop is valid when it is a finite fraction rect inside the frame: w,h > 0, x,y >= 0, x+w <= 1, y+h <= 1. */
export function isValidCrop(c: unknown): c is CaptureCrop {
  if (typeof c !== 'object' || c === null) return false
  const { x, y, w, h } = c as Record<string, unknown>
  if (![x, y, w, h].every((n) => typeof n === 'number' && Number.isFinite(n))) return false
  const [cx, cy, cw, ch] = [x, y, w, h] as number[]
  return cx! >= 0 && cy! >= 0 && cw! > 0 && ch! > 0 && cx! + cw! <= 1 && cy! + ch! <= 1
}

/**
 * Fraction crop to a pixel rect inside a width x height frame. No crop, or one that rounds to less than
 * 4 px either way, is null: the whole frame is never taken for the contract panel.
 */
export function cropRect(crop: CaptureCrop | null, width: number, height: number): PixelRect | null {
  if (!crop) return null
  // clip the rect to the frame (a negative origin shrinks it rather than shifting it)
  const x0 = Math.min(Math.max(0, Math.round(crop.x * width)), width)
  const y0 = Math.min(Math.max(0, Math.round(crop.y * height)), height)
  const x1 = Math.min(Math.round((crop.x + crop.w) * width), width)
  const y1 = Math.min(Math.round((crop.y + crop.h) * height), height)
  const [x, y, w, h] = [x0, y0, x1 - x0, y1 - y0]
  return w < MIN_CROP_PX || h < MIN_CROP_PX ? null : { x, y, width: w, height: h }
}

/** The game's own window is titled exactly "Star Citizen"; a browser tab or chat about the game is not it. */
export const isGameWindowTitle = (name: string): boolean => name.trim().toLowerCase() === 'star citizen'

/** The game window among captured windows (the biggest, if there are several), or null. */
export function pickGameWindow<T extends { name: string }>(sources: T[], area: (source: T) => number): T | null {
  const games = sources.filter((s) => isGameWindowTitle(s.name))
  return games.length === 0 ? null : games.reduce((a, b) => (area(b) > area(a) ? b : a))
}

/** Exclusive fullscreen returns a black frame; true when under 1% of sampled pixels are lit. `bgra` is raw 4 bytes per pixel. */
export function isMostlyBlack(bgra: Uint8Array, width: number, height: number): boolean {
  if (width < 4 || height < 4) return true
  const pixels = Math.floor(bgra.length / 4)
  const stride = Math.max(1, Math.floor(pixels / MAX_SAMPLES))
  let lit = 0
  let checked = 0
  for (let p = 0; p < pixels; p += stride) {
    const i = p * 4
    checked++
    if (bgra[i]! > LIT_CHANNEL || bgra[i + 1]! > LIT_CHANNEL || bgra[i + 2]! > LIT_CHANNEL) lit++
  }
  return checked > 0 && lit / checked < 0.01
}

/** Display ids are reassigned across reboots, so a display is keyed by position and resolution. */
export function displayKey(b: { x: number; y: number; width: number; height: number }): string {
  return `${b.x}_${b.y}_${b.width}x${b.height}`
}

const MODIFIERS = new Set(['command', 'cmd', 'control', 'ctrl', 'commandorcontrol', 'cmdorctrl', 'alt', 'option', 'altgr', 'shift', 'super', 'meta'])
const NAMED_KEYS = new Set([
  'space', 'tab', 'capslock', 'numlock', 'scrolllock', 'backspace', 'delete', 'insert', 'return', 'enter',
  'up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown', 'escape', 'esc', 'plus',
  'printscreen', 'pause'
])
const KEY = /^(?:[a-z0-9]|f(?:[1-9]|1\d|2[0-4])|num(?:[0-9]|dec|add|sub|mult|div)|[`\-=[\]\\;',./])$/

const F_KEY = /^f(?:[1-9]|1\d|2[0-4])$/

/**
 * Electron accelerator syntax: unique modifiers and exactly one trailing key, joined by '+'. A global shortcut
 * takes its key from every app, the game included, so only an F-key may go without a modifier.
 */
export function isValidAccelerator(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim() === '' || value !== value.trim()) return false
  const parts = value.split('+')
  const key = parts.pop()!.toLowerCase()
  if (!(KEY.test(key) || NAMED_KEYS.has(key))) return false
  if (parts.length === 0 && !F_KEY.test(key)) return false
  const seen = new Set<string>()
  for (const part of parts) {
    const m = part.toLowerCase()
    if (!MODIFIERS.has(m) || seen.has(m)) return false
    seen.add(m)
  }
  return true
}
