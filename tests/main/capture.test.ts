import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { cropRect, displayKey, isGameWindowTitle, isMostlyBlack, isValidAccelerator, isValidCrop, pickGameWindow } from '../../src/main/capture/cropMath'
import { applyCapturePatch, createDefaultSettings, DEFAULT_CAPTURE, loadSettings } from '../../src/main/settings'

const frame = (w: number, h: number, pixel: [number, number, number]): Uint8Array => {
  const out = new Uint8Array(w * h * 4)
  for (let i = 0; i < w * h; i++) out.set([pixel[0], pixel[1], pixel[2], 255], i * 4)
  return out
}

describe('isMostlyBlack', () => {
  it('flags an all-black frame', () => expect(isMostlyBlack(frame(64, 64, [0, 0, 0]), 64, 64)).toBe(true))
  it('treats near-black noise (<= 16) as black', () => expect(isMostlyBlack(frame(64, 64, [16, 10, 3]), 64, 64)).toBe(true))
  it('accepts a lit frame', () => expect(isMostlyBlack(frame(64, 64, [40, 90, 200]), 64, 64)).toBe(false))
  it('accepts a frame lit in a single channel', () => expect(isMostlyBlack(frame(64, 64, [0, 0, 17]), 64, 64)).toBe(false))
  it('a frame with only a few lit pixels still counts as black, a larger lit area does not', () => {
    const f = frame(100, 100, [0, 0, 0])
    for (let i = 0; i < 20; i++) f.set([255, 255, 255, 255], i * 4) // 0.2% lit
    expect(isMostlyBlack(f, 100, 100)).toBe(true)
    for (let i = 0; i < 500; i++) f.set([255, 255, 255, 255], i * 4) // 5% lit
    expect(isMostlyBlack(f, 100, 100)).toBe(false)
  })
  it('a frame smaller than 4 px is black', () => expect(isMostlyBlack(frame(3, 3, [255, 255, 255]), 3, 3)).toBe(true))
})

describe('cropRect', () => {
  it('maps fractions to pixels', () => {
    expect(cropRect({ x: 0.5, y: 0.25, w: 0.25, h: 0.5 }, 1920, 1080)).toEqual({ x: 960, y: 270, width: 480, height: 540 })
  })
  it('is resolution independent', () => {
    expect(cropRect({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 }, 3840, 2160)).toEqual({ x: 1920, y: 1080, width: 1920, height: 1080 })
  })
  it('no crop is no rect: the whole frame is never the contract', () => expect(cropRect(null, 800, 600)).toBeNull())
  it('clamps a rect that rounds past the edge', () => {
    expect(cropRect({ x: 0.9, y: 0.9, w: 0.1, h: 0.1 }, 1005, 1005)).toEqual({ x: 905, y: 905, width: 100, height: 100 })
    const r = cropRect({ x: 0.55, y: 0, w: 0.45, h: 1 }, 99, 50)!
    expect(r.x + r.width).toBeLessThanOrEqual(99)
  })
  it('clamps an out-of-range rect into the frame', () => {
    expect(cropRect({ x: -0.5, y: 0.5, w: 2, h: 2 }, 100, 100)).toEqual({ x: 0, y: 50, width: 100, height: 50 })
  })
  it('a negative origin shrinks the rect instead of shifting it', () => {
    expect(cropRect({ x: -0.25, y: 0, w: 0.5, h: 1 } as never, 100, 100)).toEqual({ x: 0, y: 0, width: 25, height: 100 })
  })
  it('a crop under 4 px is invalid, not the whole frame', () => {
    expect(cropRect({ x: 0.1, y: 0.1, w: 0.001, h: 0.5 }, 1000, 1000)).toBeNull()
  })
})

describe('game window', () => {
  it.each([
    ['Star Citizen', true],
    ['  star citizen ', true],
    ['STAR CITIZEN', true],
    ['Star Citizen - YouTube - Google Chrome', false],
    ['Star Citizen 4.x hauling guide - YouTube - Google Chrome', false],
    ['RSI Launcher', false],
    ['#star-citizen | Discord', false],
    ['Star Citizens', false],
    ['', false]
  ])('%j is the game: %s', (title, game) => expect(isGameWindowTitle(title)).toBe(game))

  const win = (name: string, area = 100): { name: string; area: number } => ({ name, area })
  const pick = (sources: { name: string; area: number }[]) => pickGameWindow(sources, (s) => s.area)

  it('only a window titled exactly "Star Citizen" is picked; no loose fallback', () => {
    expect(pick([win('Star Citizen - YouTube - Google Chrome', 900), win('Star Citizen', 100), win('RSI Launcher', 500)])?.name).toBe('Star Citizen')
    expect(pick([win('Star Citizen - YouTube - Google Chrome'), win('RSI Launcher'), win('Star Citizen 4.x hauling guide - Chrome')])).toBeNull()
    expect(pick([])).toBeNull()
  })

  it('of several game windows the biggest wins', () => {
    expect(pick([win('Star Citizen', 100), win('star citizen', 400)])).toEqual(win('star citizen', 400))
  })
})

describe('isValidCrop', () => {
  it('accepts a rect inside the frame, including the full frame', () => {
    expect(isValidCrop({ x: 0.1, y: 0.2, w: 0.5, h: 0.5 })).toBe(true)
    expect(isValidCrop({ x: 0, y: 0, w: 1, h: 1 })).toBe(true)
  })
  it.each([
    [{ x: 0.5, y: 0, w: 0.6, h: 1 }],
    [{ x: 0, y: 0, w: 0, h: 1 }],
    [{ x: -0.1, y: 0, w: 0.5, h: 0.5 }],
    [{ x: 0, y: 0, w: NaN, h: 0.5 }],
    [{ x: 0, y: 0, w: 0.5 }],
    ['crop'],
    [null]
  ])('rejects %j', (c) => expect(isValidCrop(c)).toBe(false))
})

describe('isValidAccelerator', () => {
  it.each(['Ctrl+Shift+F9', 'F9', 'CommandOrControl+Alt+K', 'Alt+1', 'Ctrl+Space', 'Shift+PageUp', 'ctrl+f12'])('accepts %s', (a) => expect(isValidAccelerator(a)).toBe(true))
  it.each(['', '   ', 'Ctrl+', '+F9', 'Ctrl+Ctrl+F9', 'Ctrl+Shift', 'Hyper+F9', 'Ctrl+F25', 'Ctrl+AB', ' Ctrl+F9', 'Ctrl + F9'])('rejects %j', (a) => expect(isValidAccelerator(a)).toBe(false))
  // a global shortcut takes the key from every app, the game included: only an F-key may go without a modifier
  it.each(['W', 'Space', 'a', '1', 'Enter', 'num5'])('rejects the bare key %j', (a) => expect(isValidAccelerator(a)).toBe(false))
  it('rejects non-strings', () => {
    expect(isValidAccelerator(undefined)).toBe(false)
    expect(isValidAccelerator(9)).toBe(false)
  })
})

describe('displayKey', () => {
  it('keys a display by position and resolution', () => expect(displayKey({ x: 1920, y: 0, width: 2560, height: 1440 })).toBe('1920_0_2560x1440'))
})

describe('capture settings', () => {
  it('defaults', () => {
    expect(createDefaultSettings().capture).toEqual({ displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: true, autoScanOnAccept: true, shutterSound: true })
  })
  it('applies a valid partial patch and keeps the rest', () => {
    const next = applyCapturePatch(DEFAULT_CAPTURE, { crop: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, hotkey: 'F8' })
    expect(applyCapturePatch(DEFAULT_CAPTURE, { autoAddClean: false }).autoAddClean).toBe(false)
    expect(applyCapturePatch(DEFAULT_CAPTURE, { autoScanOnAccept: false })).toMatchObject({ autoScanOnAccept: false, shutterSound: true })
    expect(applyCapturePatch(DEFAULT_CAPTURE, { shutterSound: false })).toMatchObject({ autoScanOnAccept: true, shutterSound: false })
    expect(next).toEqual({ displayId: null, crop: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, freightCrop: null, hotkey: 'F8', storeCaptures: true, autoAddClean: true, autoScanOnAccept: true, shutterSound: true })
  })
  it('sets and clears the freight terminal crop apart from the contract crop', () => {
    const set = applyCapturePatch(DEFAULT_CAPTURE, { freightCrop: { x: 0.05, y: 0.05, w: 0.9, h: 0.9 } })
    expect(set).toMatchObject({ crop: null, freightCrop: { x: 0.05, y: 0.05, w: 0.9, h: 0.9 } })
    expect(applyCapturePatch(set, { freightCrop: null })).toEqual(DEFAULT_CAPTURE)
  })
  it('null clears the crop and display', () => {
    const set = applyCapturePatch(DEFAULT_CAPTURE, { crop: { x: 0, y: 0, w: 1, h: 1 }, displayId: '0_0_1920x1080' })
    expect(applyCapturePatch(set, { crop: null, displayId: null })).toEqual(DEFAULT_CAPTURE)
  })
  it.each([
    [{ crop: { x: 0.5, y: 0, w: 0.9, h: 1 } }, 'capture.crop'],
    [{ freightCrop: { x: 0.5, y: 0, w: 0.9, h: 1 } }, 'capture.freightCrop'],
    [{ hotkey: '' }, 'capture.hotkey'],
    [{ hotkey: 'Ctrl+' }, 'capture.hotkey'],
    [{ storeCaptures: 'yes' }, 'capture.storeCaptures'],
    [{ autoAddClean: 'yes' }, 'capture.autoAddClean'],
    [{ autoScanOnAccept: 'yes' }, 'capture.autoScanOnAccept'],
    [{ shutterSound: 1 }, 'capture.shutterSound'],
    [{ displayId: 3 }, 'capture.displayId'],
    [{ other: 1 }, 'unknown capture setting']
  ])('rejects %j', (patch, message) => expect(() => applyCapturePatch(DEFAULT_CAPTURE, patch)).toThrow(message))
})

describe('capture settings on disk', () => {
  it('keeps valid fields and resets invalid ones to defaults', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bca-capture-'))
    try {
      const file = join(dir, 'settings.json')
      writeFileSync(file, JSON.stringify({ lan: { token: 't' }, capture: { displayId: '0_0_1920x1080', crop: { x: 0.9, y: 0, w: 0.5, h: 1 }, hotkey: 'F7', storeCaptures: 'no', autoScanOnAccept: false, shutterSound: 'loud' } }))
      expect(loadSettings(file).capture).toEqual({ displayId: '0_0_1920x1080', crop: null, freightCrop: null, hotkey: 'F7', storeCaptures: true, autoAddClean: true, autoScanOnAccept: false, shutterSound: true })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
