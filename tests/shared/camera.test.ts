import { describe, expect, it } from 'vitest'
import { normalizeDirection, sameDirection } from '@shared/camera'

describe('normalizeDirection', () => {
  it('scales a direction to unit length', () => {
    expect(normalizeDirection([0, 0, 2])).toEqual([0, 0, 1])
  })

  it('refuses a zero vector, non-finite numbers and anything not three numbers', () => {
    expect(normalizeDirection([0, 0, 0])).toBeNull()
    expect(normalizeDirection([NaN, 1, 0])).toBeNull()
    expect(normalizeDirection([Infinity, 1, 0])).toBeNull()
    expect(normalizeDirection('x')).toBeNull()
    expect(normalizeDirection([1, 2])).toBeNull()
    expect(normalizeDirection([1, 2, 3, 4])).toBeNull()
    expect(normalizeDirection([1, '2', 3])).toBeNull()
    expect(normalizeDirection(null)).toBeNull()
  })

  it('clamps a vertical direction instead of refusing it, and keeps it unit length', () => {
    const up = normalizeDirection([0, 1, 0])!
    expect(up[1]).toBeLessThan(1)
    expect(Math.abs(up[1])).toBeLessThanOrEqual(0.99999 + 1e-12)
    expect(Math.hypot(...up)).toBeCloseTo(1, 9)
    const down = normalizeDirection([0.001, -5, 0])!
    expect(down[1]).toBeLessThan(0)
    expect(Math.abs(down[1])).toBeLessThanOrEqual(0.99999 + 1e-12)
    expect(Math.hypot(...down)).toBeCloseTo(1, 9)
  })

  it('keeps the TOP preset within a third of a degree of straight down', () => {
    // the Hold screen's TOP preset direction (holdGeometry VIEW_DIR.top)
    const top = normalizeDirection([0, 1, 0.001])!
    expect(sameDirection(top, [0, 1, 0], 0.3)).toBe(true)
    expect(top[1]).toBeLessThan(1)
  })
})

describe('sameDirection', () => {
  it('is true within a degree by default, false beyond', () => {
    expect(sameDirection([0, 0, 1], normalizeDirection([0.001, 0, 1])!)).toBe(true)
    expect(sameDirection([0, 0, 1], [1, 0, 0])).toBe(false)
    expect(sameDirection([0, 0, 1], normalizeDirection([Math.tan((2 * Math.PI) / 180), 0, 1])!)).toBe(false)
  })

  it('takes another tolerance in degrees', () => {
    expect(sameDirection([0, 0, 1], normalizeDirection([Math.tan((2 * Math.PI) / 180), 0, 1])!, 3)).toBe(true)
  })
})
