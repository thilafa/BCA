// The overlay's corner symbol: one geometry for the page (where it is drawn) and the main process (where the pointer
// makes the window take the click).
import { describe, expect, it } from 'vitest'
import { OVERLAY_SYMBOL, symbolHit } from '@shared/overlaySymbol'

const FHD = { x: 0, y: 0, width: 1920, height: 1080 }

describe('the corner symbol', () => {
  it('sits 12 px from the left and the bottom, 36 px square', () => {
    expect(OVERLAY_SYMBOL).toEqual({ left: 12, bottom: 12, size: 36 })
  })

  it('is hit inside its square on the display, edges included at the top-left', () => {
    // the square spans x 12-48, y 1032-1068
    expect(symbolHit({ x: 12, y: 1032 }, FHD)).toBe(true)
    expect(symbolHit({ x: 30, y: 1050 }, FHD)).toBe(true)
    expect(symbolHit({ x: 47, y: 1067 }, FHD)).toBe(true)
  })

  it('is missed just outside it', () => {
    expect(symbolHit({ x: 11, y: 1050 }, FHD)).toBe(false)
    expect(symbolHit({ x: 48, y: 1050 }, FHD)).toBe(false)
    expect(symbolHit({ x: 30, y: 1031 }, FHD)).toBe(false)
    expect(symbolHit({ x: 30, y: 1068 }, FHD)).toBe(false)
    expect(symbolHit({ x: 960, y: 540 }, FHD)).toBe(false)
  })

  it('follows a display that is not the primary one', () => {
    // a second display to the left of the primary, lower
    const left = { x: -2560, y: 200, width: 2560, height: 1440 }
    expect(symbolHit({ x: -2530, y: 1610 }, left)).toBe(true)
    // the same spot on the primary display is not it
    expect(symbolHit({ x: 30, y: 1050 }, left)).toBe(false)
  })
})
