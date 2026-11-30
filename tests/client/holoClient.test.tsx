import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HoloEntry } from '@core/hold/holoCalibration'
import { fetchFleetyardsGrids, fetchHoloCalibration, holoFor, resetHoloEntry, saveHoloEntry, useFleetyardsGrids, useFleetyardsGridsState, useHologramToggle, useHoloCalibration } from '../../src/client/components/hold/holoClient'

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

describe("FleetYards' grids from the PC", () => {
  const fy: HoloEntry = { slug: 'drak-ironclad', verified: false, model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] }, grids: { 'hold-1': { x: 1, y: 2, z: 3, rotY: 0 } }, source: 'fleetyards' }
  const ok = { status: 'ok', reason: null, gameVersion: 'v1', fetchedAt: null, entry: fy, fore: { face: 'z-', known: true }, conflict: false, matched: [], unmatchedGrids: [], unmatchedFleetyards: [], skipped: [] }

  it('win over an unverified hand calibration or an estimate, never over the user', () => {
    const view = { ships: { 'Drake Ironclad': { ...entry, source: 'hand' } }, overridden: [], models: { 'Drake Ironclad': 'drak-ironclad' } }
    const parsed = { ...ok, status: 'ok' as const, reason: null, entry: { ...fy, gameVersion: 'v1' }, fore: { face: 'z-' as const, known: true } }
    expect(holoFor(view, 'Drake Ironclad', parsed)).toBe(parsed.entry)
    expect(holoFor({ ...view, overridden: ['Drake Ironclad'] }, 'Drake Ironclad', parsed)).toMatchObject({ source: 'hand' })
    expect(holoFor(view, 'Drake Ironclad', { ...parsed, status: 'unusable', reason: 'folded', entry: null })).toMatchObject({ source: 'hand' })
  })

  it('are read from /holo/grids/<ship>.json, checked, and fetched only for a ship with a model', async () => {
    fetchMock.mockResolvedValue(Response.json(ok))
    expect(await fetchFleetyardsGrids('Drake Ironclad')).toMatchObject({ status: 'ok', entry: { ...fy, gameVersion: 'v1' } })
    expect(fetchMock).toHaveBeenCalledWith('/holo/grids/Drake%20Ironclad.json', expect.objectContaining({ credentials: 'same-origin' }))
    fetchMock.mockClear()
    const off = renderHook(() => useFleetyardsGrids('Drake Ironclad', false))
    await act(async () => {})
    expect(off.result.current).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
    fetchMock.mockImplementation(async () => Response.json(ok))
    const on = renderHook(({ ship }) => useFleetyardsGrids(ship, true), { initialProps: { ship: 'Drake Ironclad' } })
    await waitFor(() => expect(on.result.current?.status).toBe('ok'))
    // another ship: nothing until its own answer
    fetchMock.mockImplementation(() => new Promise(() => undefined))
    on.rerender({ ship: 'MISC Hull B' })
    expect(on.result.current).toBeNull()
  })

  it("say when the ship's answer has arrived, a failure included, so a tool can wait for it", async () => {
    let answer: (r: Response) => void = () => {}
    fetchMock.mockImplementation(() => new Promise<Response>((r) => (answer = r)))
    const hook = renderHook(({ ship, on }) => useFleetyardsGridsState(ship, on), { initialProps: { ship: 'Drake Ironclad', on: true } })
    expect(hook.result.current).toEqual({ view: null, settled: false })
    await act(async () => answer(Response.json(ok)))
    expect(hook.result.current.settled).toBe(true)
    expect(hook.result.current.view?.status).toBe('ok')
    // the PC failing settles it too, with nothing to use
    fetchMock.mockImplementation(async () => new Response('down', { status: 500 }))
    hook.rerender({ ship: 'MISC Hull B', on: true })
    expect(hook.result.current.settled).toBe(false)
    await waitFor(() => expect(hook.result.current).toEqual({ view: null, settled: true }))
    // nothing to wait for without a model
    hook.rerender({ ship: 'RSI Galaxy', on: false })
    expect(hook.result.current).toEqual({ view: null, settled: true })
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
