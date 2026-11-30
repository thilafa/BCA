import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { HoloEntry } from '@core/hold/holoCalibration'
import type { Bay, ShipHold } from '@core/hold/types'
import { useBca } from '../../src/client/BcaProvider'
import type { HoldCanvasProps } from '../../src/client/components/hold/HoldCanvas'
import { HoloCalibrateScreen } from '../../src/client/screens/HoloCalibrateScreen'
import { bcaApi, holdViewOf, planView } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))
const canvas = vi.hoisted(() => ({ props: [] as HoldCanvasProps[] }))
vi.mock('../../src/client/components/hold/LazyHoldCanvas', () => ({
  LazyHoldCanvas: (props: HoldCanvasProps) => {
    canvas.props.push(props)
    return <div data-testid="hold-canvas" />
  }
}))
const lastCanvas = (): HoldCanvasProps => canvas.props[canvas.props.length - 1]!

const bay = (id: string, over: Partial<Bay> = {}): Bay => ({
  id, name: id.toUpperCase(), x: 0, y: 0, z: 0, w: 4, l: 8, h: 4, scu: 128, maxSize: null, group: 0,
  autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0], ...over
})
const ship: ShipHold = { ship: 'Drake Ironclad', totalScu: 0, loadableScu: 0, layout: 'sccargo', anchored: false, bays: [bay('a'), bay('b', { x: 6 }), bay('lift', { autoLoad: false })] }
const entry: HoloEntry = {
  slug: 'drak-ironclad',
  verified: false,
  model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] },
  grids: { a: { x: 0, y: 0, z: 0, rotY: 0 }, b: { x: 5, y: 0, z: 0, rotY: 0 } }
}

const fetchMock = vi.fn<typeof fetch>()
const calls = (method: string): [string, RequestInit][] =>
  fetchMock.mock.calls.filter(([, init]) => (init?.method ?? 'GET') === method).map(([u, init]) => [String(u), init ?? {}])

function mockBca(local = true): void {
  vi.mocked(useBca).mockReturnValue(bcaApi({ local, plan: planView({ hold: { ...holdViewOf([]), hold: ship } }) }))
}

beforeEach(() => {
  canvas.props = []
  fetchMock.mockReset()
  // the PC: SAVE keeps the override, RESET drops it, the calibration shows whichever is in force
  let saved: HoloEntry | null = null
  fetchMock.mockImplementation(async (_url, init) => {
    const method = init?.method ?? 'GET'
    if (method === 'PUT') saved = (JSON.parse(String(init!.body)) as { entry: HoloEntry }).entry
    if (method === 'DELETE') saved = null
    if (method !== 'GET') return new Response(null, { status: 204 })
    return Response.json({ ships: { 'Drake Ironclad': saved ?? entry }, overridden: saved ? ['Drake Ironclad'] : [] })
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe('CALIBRATE HOLOGRAM', () => {
  it('shows the selected ship’s hologram with its main grids; the first grid is selected', async () => {
    mockBca()
    render(<HoloCalibrateScreen onBack={() => {}} />)
    await screen.findByRole('button', { name: 'A' })
    expect(screen.getByRole('button', { name: 'A' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: 'LIFT' })).toBeNull()
    expect(lastCanvas().hologram).toEqual(entry)
    expect(lastCanvas().selectedBay).toBe('a')
    expect(screen.getByText(/NOT VERIFIED/)).toBeInTheDocument()
    // FleetYards is credited in THIRD-PARTY NOTICES only, never in the tool
    expect(screen.queryByRole('link', { name: /FleetYards/ })).toBeNull()
    expect(screen.queryByText(/Ship model:/)).toBeNull()
  })

  it('nudges the selected grid by a cell or a quarter metre, turns it, and moves and scales the model', async () => {
    mockBca()
    render(<HoloCalibrateScreen onBack={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'B' }))
    fireEvent.click(screen.getByRole('button', { name: 'X +1 CELL' }))
    fireEvent.click(screen.getByRole('button', { name: 'Z −0.25 M' }))
    fireEvent.click(screen.getByRole('button', { name: 'ROTATE 90°' }))
    expect(lastCanvas().hologram!.grids.b).toEqual({ x: 6.25, y: 0, z: -0.25, rotY: 90 })
    expect(lastCanvas().hologram!.grids.a).toEqual(entry.grids.a)
    fireEvent.click(screen.getByRole('button', { name: 'MODEL SCALE +' }))
    fireEvent.click(screen.getByRole('button', { name: 'MODEL Y +0.25 M' }))
    expect(lastCanvas().hologram!.model).toEqual({ scale: 1.01, rotation: [0, 0, 0], offset: [0, 0.25, 0] })
  })

  it('SAVE writes the entry as this PC’s override; EXPORT copies the JSON for the repo; RESET goes back to the shipped entry', async () => {
    const writeText = vi.fn(async (_text: string) => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    mockBca()
    render(<HoloCalibrateScreen onBack={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'X +0.25 M' }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'SAVE' })))
    const [url, init] = calls('PUT')[0]!
    expect(url).toBe('/holo/calibration/Drake%20Ironclad')
    expect(JSON.parse(String(init.body)).entry.grids.a).toEqual({ x: 0.25, y: 0, z: 0, rotY: 0 })
    expect(await screen.findByText('SAVED ON THIS PC')).toBeInTheDocument()

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'EXPORT' })))
    // exported for the repo it is a hand calibration
    expect(JSON.parse(writeText.mock.calls[0]![0])).toEqual({ 'Drake Ironclad': { ...entry, source: 'hand', grids: { ...entry.grids, a: { x: 0.25, y: 0, z: 0, rotY: 0 } } } })
    expect(screen.getByText('COPIED')).toBeInTheDocument()

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'RESET' })))
    expect(calls('DELETE')).toHaveLength(1)
    await waitFor(() => expect(lastCanvas().hologram!.grids.a).toEqual(entry.grids.a))
  })

  it('EXPORT waits while a SAVE or RESET is under way', async () => {
    mockBca()
    render(<HoloCalibrateScreen onBack={() => {}} />)
    await screen.findByRole('button', { name: 'A' })
    let answer: (r: Response) => void = () => {}
    fetchMock.mockImplementation(() => new Promise<Response>((r) => (answer = r)))
    act(() => fireEvent.click(screen.getByRole('button', { name: 'SAVE' })))
    expect(screen.getByRole('button', { name: 'EXPORT' })).toBeDisabled()
    await act(async () => answer(new Response(null, { status: 204 })))
  })

  it('a refused SAVE shows why', async () => {
    mockBca()
    render(<HoloCalibrateScreen onBack={() => {}} />)
    await screen.findByRole('button', { name: 'A' })
    fetchMock.mockImplementation(async () => new Response('not a valid calibration entry for this ship', { status: 400 }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'SAVE' })))
    expect(await screen.findByRole('alert')).toHaveTextContent('not a valid calibration entry for this ship')
  })

  it('a LAN device gets no tool', () => {
    mockBca(false)
    render(<HoloCalibrateScreen onBack={() => {}} />)
    expect(screen.getByText('HOLOGRAM CALIBRATION CAN ONLY BE CHANGED ON THIS PC')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'SAVE' })).toBeNull()
    expect(screen.queryByTestId('hold-canvas')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('a ship without grid data shows its hull with no grid to move', async () => {
    fetchMock.mockImplementation(async () => Response.json({ ships: { 'Drake Ironclad': { ...entry, grids: {} } }, overridden: [] }))
    mockBca()
    render(<HoloCalibrateScreen onBack={() => {}} />)
    await waitFor(() => expect(lastCanvas().hologram?.grids).toEqual({}))
    expect(screen.queryByRole('button', { name: 'ROTATE 90°' })).toBeNull()
    expect(screen.getByRole('button', { name: 'MODEL SCALE +' })).toBeInTheDocument()
  })

  it('an estimated ship: the hull loads, the estimate is made, and the tool starts from it; SAVE makes it a user calibration', async () => {
    fetchMock.mockImplementation(async (_url, init) => {
      if ((init?.method ?? 'GET') !== 'GET') return new Response(null, { status: 204 })
      return Response.json({ ships: {}, overridden: [], models: { 'Drake Ironclad': 'drak-ironclad' } })
    })
    mockBca()
    render(<HoloCalibrateScreen onBack={() => {}} />)
    await waitFor(() => expect(lastCanvas().hologram).toMatchObject({ slug: 'drak-ironclad', seed: true }))
    expect(screen.getByText('ESTIMATING FROM THE MODEL…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'SAVE' })).toBeNull()
    // the canvas made the estimate from the loaded model
    const made: HoloEntry = { ...entry, source: 'estimate', grids: { a: { x: 1, y: -2, z: 3, rotY: 0 } } }
    act(() => lastCanvas().onHologramEntry!(made))
    expect(await screen.findByRole('heading')).toHaveTextContent('ESTIMATED')
    // every main grid gets a placement to move (b where today's view puts it)
    expect(lastCanvas().hologram!.grids.a).toEqual(made.grids.a)
    expect(Object.keys(lastCanvas().hologram!.grids).sort()).toEqual(['a', 'b'])
    fireEvent.click(screen.getByRole('button', { name: 'X +0.25 M' }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'SAVE' })))
    expect(JSON.parse(String(calls('PUT')[0]![1].body)).entry.grids.a).toEqual({ x: 1.25, y: -2, z: 3, rotY: 0 })
  })
  it("waits for FleetYards' answer before starting, so a late answer never wipes the estimate or the edits made on it", async () => {
    let grids: (r: Response) => void = () => {}
    fetchMock.mockImplementation(async (url, init) => {
      if ((init?.method ?? 'GET') !== 'GET') return new Response(null, { status: 204 })
      if (String(url).startsWith('/holo/grids/')) return new Promise<Response>((r) => (grids = r))
      return Response.json({ ships: {}, overridden: [], models: { 'Drake Ironclad': 'drak-ironclad' } })
    })
    mockBca()
    render(<HoloCalibrateScreen onBack={() => {}} />)
    expect(await screen.findByText('LOADING FLEETYARDS GRIDS…')).toBeInTheDocument()
    expect(screen.queryByTestId('hold-canvas')).toBeNull()
    expect(screen.queryByRole('button', { name: 'SAVE' })).toBeNull()
    // FleetYards' grids cannot be used: the estimate it is
    await act(async () => grids(Response.json({ status: 'unusable', reason: 'folded', gameVersion: null, fetchedAt: null, entry: null, fore: null, conflict: false, matched: [], unmatchedGrids: [], unmatchedFleetyards: [], skipped: [] })))
    expect(await screen.findByText('ESTIMATING FROM THE MODEL…')).toBeInTheDocument()
    const made: HoloEntry = { ...entry, source: 'estimate', grids: { a: { x: 1, y: -2, z: 3, rotY: 0 } } }
    act(() => lastCanvas().onHologramEntry!(made))
    fireEvent.click(await screen.findByRole('button', { name: 'X +0.25 M' }))
    // the seed the canvas estimated from is one object: re-rendering never sends it back to ESTIMATING
    mockBca()
    act(() => fireEvent.click(screen.getByRole('button', { name: 'SIDE' })))
    expect(screen.queryByText('ESTIMATING FROM THE MODEL…')).toBeNull()
    expect(lastCanvas().hologram!.grids.a).toEqual({ x: 1.25, y: -2, z: 3, rotY: 0 })
  })

  it('keeps edits made while a SAVE is under way when the saved calibration comes back', async () => {
    mockBca()
    render(<HoloCalibrateScreen onBack={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'X +0.25 M' }))
    const saving = fetchMock.getMockImplementation()!
    let done: () => void = () => {}
    fetchMock.mockImplementation((url, init) =>
      (init?.method ?? 'GET') === 'PUT' ? new Promise<Response>((r) => (done = () => r(saving(url, init) as unknown as Response))).then((p) => p) : saving(url, init)
    )
    act(() => fireEvent.click(screen.getByRole('button', { name: 'SAVE' })))
    // a nudge while the PC is writing the override
    fireEvent.click(screen.getByRole('button', { name: 'Z +0.25 M' }))
    await act(async () => done())
    expect(await screen.findByText('SAVED ON THIS PC')).toBeInTheDocument()
    await waitFor(() => expect(calls('GET').filter(([u]) => u === '/holo/calibration.json').length).toBeGreaterThanOrEqual(2))
    await act(async () => {})
    expect(lastCanvas().hologram!.grids.a).toEqual({ x: 0.25, y: 0, z: 0.25, rotY: 0 })
  })

  it("starts from FleetYards' placement over an unverified hand calibration; EXPORT drops the game version", async () => {
    const fy = { ...entry, source: 'fleetyards', model: { scale: 1, rotation: [0, 180, 0], offset: [0, 0, 0] }, grids: { a: { x: 1, y: -3.5, z: -12.25, rotY: 0 }, b: { x: 4.75, y: -3.5, z: -12.25, rotY: 0 } } }
    fetchMock.mockImplementation(async (url, init) => {
      if ((init?.method ?? 'GET') !== 'GET') return new Response(null, { status: 204 })
      if (String(url).startsWith('/holo/grids/'))
        return Response.json({ status: 'ok', reason: null, gameVersion: '4.10.3-live.1', fetchedAt: null, entry: fy, fore: { face: 'z+', known: true }, conflict: false, matched: [], unmatchedGrids: [], unmatchedFleetyards: [], skipped: [] })
      return Response.json({ ships: { 'Drake Ironclad': { ...entry, source: 'hand' } }, overridden: [] })
    })
    mockBca()
    render(<HoloCalibrateScreen onBack={() => {}} />)
    await waitFor(() => expect(lastCanvas().hologram).toMatchObject({ source: 'fleetyards', grids: fy.grids }))
    expect(screen.getByRole('heading')).toHaveTextContent('FROM FLEETYARDS')
    // the FRONT mark follows the bow FleetYards' grids imply
    expect(lastCanvas().hold.fore).toEqual({ face: 'z+', known: true })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'EXPORT' })))
    const exported = (screen.getByLabelText('Exported calibration') as HTMLTextAreaElement).value
    expect(JSON.parse(exported)['Drake Ironclad']).toMatchObject({ source: 'hand', model: { rotation: [0, 180, 0] } })
    expect(exported).not.toMatch(/gameVersion/)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'SAVE' })))
    expect(JSON.parse(String(calls('PUT')[0]![1].body)).entry.grids).toEqual(fy.grids)
  })
})
