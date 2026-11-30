import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HoloEntry } from '@core/hold/holoCalibration'
import { fetchHoloCalibration, holoFor, resetHoloEntry, saveHoloEntry, useHologramToggle, useHoloCalibration } from '../../src/client/components/hold/holoClient'

const entry: HoloEntry = { slug: 'drak-ironclad', verified: false, model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] }, grids: {} }
const fetchMock = vi.fn<typeof fetch>()

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe('holoFor', () => {
  it('the entry in force, else the seed of an estimate for a ship with a model, else none', () => {
    const view = { ships: { 'Drake Ironclad': entry }, overridden: [], models: { 'Drake Ironclad': 'drak-ironclad', 'MISC Hull B': 'misc-hull-b' } }
    expect(holoFor(view, 'Drake Ironclad')).toEqual(entry)
    expect(holoFor(view, 'MISC Hull B')).toMatchObject({ slug: 'misc-hull-b', source: 'estimate', seed: true })
    expect(holoFor(view, 'Gatac Hyun')).toBeNull()
    expect(holoFor(null, 'Drake Ironclad')).toBeNull()
    expect(holoFor(view, null)).toBeNull()
  })
})

describe('the calibration from the PC', () => {
  it('reads /holo/calibration.json, keeping only valid entries', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ ships: { 'Drake Ironclad': entry, Bad: { slug: 'NO' } }, overridden: ['Drake Ironclad'], models: { 'MISC Hull B': 'misc-hull-b', Bad: 'NO' } })
    )
    expect(await fetchHoloCalibration()).toEqual({ ships: { 'Drake Ironclad': entry }, overridden: ['Drake Ironclad'], models: { 'MISC Hull B': 'misc-hull-b' } })
    expect(fetchMock).toHaveBeenCalledWith('/holo/calibration.json', expect.objectContaining({ credentials: 'same-origin' }))
  })

  it('the hook gives null until it arrives, and stays null when the PC cannot be reached', async () => {
    fetchMock.mockResolvedValue(Response.json({ ships: { 'Drake Ironclad': entry }, overridden: [] }))
    const ok = renderHook(() => useHoloCalibration())
    expect(ok.result.current.calibration).toBeNull()
    await waitFor(() => expect(ok.result.current.calibration?.ships['Drake Ironclad']).toEqual(entry))
    fetchMock.mockRejectedValue(new TypeError('offline'))
    const down = renderHook(() => useHoloCalibration())
    await act(async () => {})
    expect(down.result.current.calibration).toBeNull()
  })

  it('SAVE puts the entry for the ship; RESET deletes it; a refusal surfaces its text', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }))
    await saveHoloEntry('Drake Ironclad', entry)
    expect(fetchMock).toHaveBeenLastCalledWith('/holo/calibration/Drake%20Ironclad', expect.objectContaining({ method: 'PUT', body: JSON.stringify({ entry }) }))
    await resetHoloEntry('Drake Ironclad')
    expect(fetchMock).toHaveBeenLastCalledWith('/holo/calibration/Drake%20Ironclad', expect.objectContaining({ method: 'DELETE' }))
    fetchMock.mockResolvedValue(new Response('HOLOGRAM CALIBRATION CAN ONLY BE CHANGED ON THIS PC', { status: 403 }))
    await expect(saveHoloEntry('Drake Ironclad', entry)).rejects.toThrow('HOLOGRAM CALIBRATION CAN ONLY BE CHANGED ON THIS PC')
  })
})

describe('HOLOGRAM · ON/OFF', () => {
  beforeEach(() => localStorage.removeItem('bca.hologram'))

  const pointer = (fine: boolean) => vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(any-pointer: fine)' ? fine : false }))

  it('is on by default on a PC (a fine pointer) and remembered per client', () => {
    pointer(true)
    const first = renderHook(() => useHologramToggle())
    expect(first.result.current[0]).toBe(true)
    act(() => first.result.current[1](false))
    expect(first.result.current[0]).toBe(false)
    expect(renderHook(() => useHologramToggle()).result.current[0]).toBe(false)
  })

  it('is off by default on a touch tablet until the owner has tried it there; turning it on is remembered', () => {
    pointer(false)
    const first = renderHook(() => useHologramToggle())
    expect(first.result.current[0]).toBe(false)
    act(() => first.result.current[1](true))
    expect(renderHook(() => useHologramToggle()).result.current[0]).toBe(true)
  })
})
