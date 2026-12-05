import { describe, expect, it } from 'vitest'
import { faceLow, fmtEta, fmtFixed, fmtGrouped, fmtHeading, fmtPercent, fmtSigned, meterLevel } from '@core/flight/format'

describe('flight format', () => {
  it('shows an unavailable reading as a dash', () => {
    for (const f of [fmtHeading, fmtGrouped, fmtSigned, fmtPercent]) expect(f(null)).toBe('—')
    expect(fmtFixed(null, 2)).toBe('—')
  })
  it('a non-finite number is unavailable too, never printed', () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      for (const f of [fmtHeading, fmtGrouped, fmtSigned, fmtPercent, fmtEta]) expect(f(bad)).toBe('—')
      expect(fmtFixed(bad, 1)).toBe('—')
      expect(meterLevel(bad)).toBeNull()
      expect(faceLow(bad)).toBe(false)
    }
  })
  it('clamps ratios to 0..1', () => {
    expect(fmtPercent(1.2)).toBe('100%')
    expect(fmtPercent(-0.3)).toBe('0%')
    expect(meterLevel(1.5)).toBe('ok')
    expect(meterLevel(-0.2)).toBe('critical')
  })
  it('formats headings', () => {
    expect(fmtHeading(66)).toBe('066°')
    expect(fmtHeading(0)).toBe('000°')
    expect(fmtHeading(359.6)).toBe('000°')
    expect(fmtHeading(360)).toBe('000°')
    expect(fmtHeading(-1)).toBe('359°')
  })
  it('groups thousands with a plain space', () => {
    expect(fmtGrouped(1840)).toBe('1 840')
    expect(fmtGrouped(1234567.6)).toBe('1 234 568')
    expect(fmtGrouped(12)).toBe('12')
    expect(fmtGrouped(-12)).toBe('-12')
    expect(fmtGrouped(-1840)).toBe('-1 840')
  })
  it('signs and fixes', () => {
    expect(fmtSigned(4.2)).toBe('+4.2')
    expect(fmtSigned(-0.5)).toBe('-0.5')
    expect(fmtSigned(0)).toBe('0.0')
    expect(fmtSigned(-0.04)).toBe('0.0')
    expect(fmtSigned(3, 0)).toBe('+3')
    expect(fmtFixed(2, 1)).toBe('2.0')
  })
  it('formats ratios and bands them', () => {
    expect(fmtPercent(0.87)).toBe('87%')
    expect(meterLevel(0.24)).toBe('low')
    expect(meterLevel(0.09)).toBe('critical')
    expect(meterLevel(0.25)).toBe('ok')
    expect(meterLevel(0.1)).toBe('low')
    expect(meterLevel(null)).toBeNull()
    expect(faceLow(0.49)).toBe(true)
    expect(faceLow(0.5)).toBe(false)
    expect(faceLow(null)).toBe(false)
  })
  it('formats a time left as m:ss', () => {
    expect(fmtEta(75)).toBe('1:15')
    expect(fmtEta(5.4)).toBe('0:05')
    expect(fmtEta(600)).toBe('10:00')
    expect(fmtEta(-3)).toBe('0:00')
    expect(fmtEta(null)).toBe('—')
  })
})
