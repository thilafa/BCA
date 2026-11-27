import css from '../../src/client/theme.css?raw'
import { beforeEach, describe, expect, it } from 'vitest'
import { LOCATION_PALETTE, locationColor, locationColorVar, setLocationColors } from '../../src/client/components/locationColors'
import { boxFill } from '../../src/client/components/hold/holdGeometry'

const PANEL = '#151a1d'
const RESERVED = ['#4fd1d9', '#f2a53a', '#e5484d', '#d946ef']
const rgb = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const luminance = (hex: string): number => {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}
const distance = (a: string, b: string): number => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]!))
const hue = (hex: string): number => {
  const [r, g, b] = rgb(hex).map((v) => v / 255) as [number, number, number]
  const max = Math.max(r, g, b)
  const d = max - Math.min(r, g, b)
  const h = d === 0 ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return (h * 60 + 360) % 360
}
const saturation = (hex: string): number => (Math.max(...rgb(hex)) - Math.min(...rgb(hex))) / Math.max(...rgb(hex))
const hueGap = (a: string, b: string): number => {
  const d = Math.abs(hue(a) - hue(b))
  return Math.min(d, 360 - d)
}

beforeEach(() => setLocationColors({}))

describe('palette', () => {
  it('has 12 colors that avoid the reserved accents and read on the panel', () => {
    expect(LOCATION_PALETTE).toHaveLength(12)
    for (const hex of LOCATION_PALETTE) {
      expect(contrast(hex, PANEL)).toBeGreaterThanOrEqual(3)
      for (const accent of RESERVED) {
        expect(distance(hex, accent)).toBeGreaterThanOrEqual(40)
        // a saturated color keeps 25 degrees of hue from every accent; a muted one (low saturation) is far in RGB instead
        if (saturation(hex) >= 0.45) expect(hueGap(hex, accent)).toBeGreaterThanOrEqual(25)
        else expect(distance(hex, accent)).toBeGreaterThanOrEqual(60)
      }
    }
  })

  it('has no near-duplicates', () => {
    for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) expect(distance(LOCATION_PALETTE[i]!, LOCATION_PALETTE[j]!)).toBeGreaterThanOrEqual(30)
  })

  it('is mirrored by the --loc-1..--loc-12 tokens of the theme and by the box fills', () => {
    LOCATION_PALETTE.forEach((hex, i) => {
      expect(css).toContain(`--loc-${i + 1}: ${hex};`)
      expect(boxFill(i + 1)).toBe(hex)
    })
  })
})


describe('run colors from the snapshot', () => {
  it('uses the assigned palette color for a place of the run', () => {
    setLocationColors({ 'ruin-station': 2, 'patch-city': 5 })
    expect(locationColor('ruin-station')).toBe(2)
    expect(locationColorVar('ruin-station')).toBe('var(--loc-2)')
    expect(locationColorVar('ruin-station')).not.toBe(locationColorVar('patch-city'))
  })

  it('renders a place outside the run neutral steel', () => {
    setLocationColors({ a: 1 })
    expect(locationColor('elsewhere')).toBeNull()
    expect(locationColorVar('elsewhere')).toBe('var(--dest-unknown)')
    expect(boxFill(locationColor('elsewhere'))).toBe('#6b7479')
  })
})
