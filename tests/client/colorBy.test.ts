import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { boxColorIndex, cargoColorVar, COLOR_BY_KEY, parseColorBy, useColorBy } from '../../src/client/components/hold/colorBy'
import { setLocationColors } from '../../src/client/components/locationColors'

beforeEach(() => {
  localStorage.clear()
  setLocationColors({})
})
afterEach(() => vi.restoreAllMocks())

describe('colorBy', () => {
  it("parseColorBy: 'cargo' and 'location' read back; null, '' and 'CARGO ' read as location", () => {
    expect(parseColorBy('cargo')).toBe('cargo')
    expect(parseColorBy('location')).toBe('location')
    for (const raw of [null, '', 'CARGO ']) expect(parseColorBy(raw)).toBe('location')
  })

  it('useColorBy starts at location with empty storage and remembers cargo across a remount', () => {
    const first = renderHook(() => useColorBy())
    expect(first.result.current[0]).toBe('location')
    act(() => first.result.current[1]('cargo'))
    expect(first.result.current[0]).toBe('cargo')
    expect(localStorage.getItem(COLOR_BY_KEY)).toBe('cargo')
    first.unmount()
    expect(renderHook(() => useColorBy()).result.current[0]).toBe('cargo')
  })

  it('useColorBy survives storage that throws on read and on write (stays usable for the page)', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('refused')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('refused')
    })
    const hook = renderHook(() => useColorBy())
    expect(hook.result.current[0]).toBe('location')
    act(() => hook.result.current[1]('cargo'))
    expect(hook.result.current[0]).toBe('cargo')
  })

  it("boxColorIndex: location mode uses the destination's colour, unknown destination null; cargo mode uses the commodity's colour, a box the view does not list null", () => {
    setLocationColors({ 'loc-a': 4 })
    const cargo = new Map([['iron', 2]])
    expect(boxColorIndex('location', { destId: 'loc-a', commodity: 'Iron' }, cargo)).toBe(4)
    expect(boxColorIndex('location', { destId: 'elsewhere', commodity: 'Iron' }, cargo)).toBeNull()
    expect(boxColorIndex('location', { destId: null, commodity: 'Iron' }, cargo)).toBeNull()
    expect(boxColorIndex('cargo', { destId: 'loc-a', commodity: ' IRON' }, cargo)).toBe(2)
    expect(boxColorIndex('cargo', { destId: 'loc-a', commodity: 'Gold' }, cargo)).toBeNull()
    expect(boxColorIndex('cargo', undefined, cargo)).toBeNull()
    expect(boxColorIndex('location', undefined, cargo)).toBeNull()
  })

  it('cargoColorVar gives var(--loc-n) and var(--dest-unknown) for no colour', () => {
    const cargo = new Map([['iron', 7]])
    expect(cargoColorVar(cargo, 'iron')).toBe('var(--loc-7)')
    expect(cargoColorVar(cargo, 'gold')).toBe('var(--dest-unknown)')
  })
})
