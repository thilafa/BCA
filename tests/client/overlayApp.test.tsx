import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { HeldStop } from '@core/hold/stopWork'
import type { HoldView, ShipHold } from '@core/hold/types'
import type { PlanStop } from '@core/plan/buildPlan'
import type { OverlayRuntime, OverlaySettings, ViewState } from '@shared/protocol'
import type { HoldCanvasProps } from '../../src/client/components/hold/HoldCanvas'
import { useBca, type BcaApi } from '../../src/client/BcaProvider'
import { OverlayApp } from '../../src/client/overlay/OverlayApp'
import { bcaApi, holdViewOf, line, LOCATIONS, OVERLAY_SETTINGS, planView } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({
  useBca: vi.fn(),
  BcaProvider: ({ children }: { children: React.ReactNode }) => children
}))

// three stays out of jsdom: the card's canvas is a stub that records what it was given
const canvas = vi.hoisted(() => ({ props: [] as HoldCanvasProps[] }))
vi.mock('../../src/client/components/hold/LazyHoldCanvas', () => ({
  LazyHoldCanvas: (props: HoldCanvasProps) => {
    canvas.props.push(props)
    return <div data-testid="hold-canvas" />
  }
}))
const lastCanvas = (): HoldCanvasProps => canvas.props[canvas.props.length - 1]!

const ship: ShipHold = {
  ship: 'Test', totalScu: 256, loadableScu: 256, layout: 'sccargo', anchored: false,
  bays: [{ id: 'bay', name: 'Bay', x: 0, y: 0, z: 0, w: 4, l: 16, h: 4, scu: 256, maxSize: null, group: 0, autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0] }]
}

const LOCS = [...LOCATIONS, { ...LOCATIONS[0]!, id: 'ruin', name: 'Ruin Station' }]
const DEST: Record<string, string> = { 'C0:0': 'everus', 'C1:0': 'ruin', 'C2:0': 'seraphim' }
const c0 = { contractId: 'C0', objectiveId: 'C0:0', scu: 16, boxes: [16], commodity: 'Gold' }
const c2 = { contractId: 'C2', objectiveId: 'C2:0', scu: 64, boxes: [32, 32], commodity: 'Titanium' }

/** a hold view of `stops` on the test ship, each box with its destination */
const shipHold = (stops: PlanStop[]): HoldView => {
  const hold = holdViewOf(stops)
  return { ...hold, hold: ship, boxes: hold.boxes.map((b) => ({ ...b, destId: DEST[b.objectiveId] ?? null })) }
}

/** Everus Harbor: one box comes off, then loads for Ruin Station (C1) and Seraphim (C2), dropped in that order */
function everusPlan(): ReturnType<typeof planView> {
  const [pick, drop] = planView().stops as [PlanStop, PlanStop]
  const stops: PlanStop[] = [
    { ...pick, locationId: 'everus', drops: [line(c0)], picks: [line(), line(c2)] },
    { ...drop, locationId: 'ruin', drops: [line()] },
    { ...drop, locationId: 'seraphim', drops: [line(c2)] }
  ]
  return planView({ stops, nextStop: stops[0]!, hold: shipHold(stops) })
}

/** Ruin Station first: one box of C1 comes off, nothing loads */
function ruinPlan(): ReturnType<typeof planView> {
  const [, drop] = planView().stops as [PlanStop, PlanStop]
  const stops: PlanStop[] = [{ ...drop, locationId: 'ruin', drops: [line({ scu: 16, boxes: [16] })] }]
  return planView({ stops, nextStop: stops[0]!, hold: shipHold(stops) })
}

interface Setup {
  plan?: ReturnType<typeof planView>
  overlay?: Partial<OverlayRuntime>
  settings?: Partial<OverlaySettings>
  view?: Partial<ViewState>
}

const apiFor = ({ plan = everusPlan(), overlay = {}, settings = {}, view = {} }: Setup = {}): BcaApi =>
  bcaApi(
    {
      plan,
      locations: LOCS,
      settings: { overlay: { ...OVERLAY_SETTINGS, enabled: true, ...settings } } as unknown as BcaApi['settings'],
      view: { camera: [1, 1, 1], held: null, arrivedSince: false, ...view },
      overlay: { mode: 'playing', hidden: false, ticks: 0, ...overlay }
    },
    { currentLocation: 'everus' }
  )

const mockBca = (setup: Setup = {}): BcaApi => {
  const api = apiFor(setup)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

const BAR = 'AT EVERUS HARBOR · NEXT ▸ RUIN STATION'
const card = (): HTMLElement => screen.getByRole('region', { name: 'HOLD' })
const bar = (): HTMLElement => screen.getByRole('region', { name: 'NEXT STOP' })
const symbol = (): HTMLElement => screen.getByRole('button', { name: 'BCA OVERLAY' })
const openMenu = (): HTMLElement => {
  fireEvent.click(symbol())
  return screen.getByRole('menu', { name: 'OVERLAY' })
}
const pct = (v: string): number => Number.parseFloat(v)

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  canvas.props = []
})
afterEach(() => {
  document.body.classList.remove('overlay')
})

describe('OverlayApp', () => {
  it('renders nothing until the first snapshot and the overlay settings are there', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ settings: null, locations: LOCS }))
    const { container } = render(<OverlayApp />)
    expect(container.textContent).toBe('')
    expect(document.body.classList.contains('overlay')).toBe(true)
  })

  it('shows the bar and the first step', () => {
    mockBca()
    render(<OverlayApp />)
    expect(within(bar()).getByText(BAR)).toBeTruthy()
    expect(within(card()).getByText('UNLOAD · 1 BOX')).toBeTruthy()
    expect(within(card()).getByText('16 SCU')).toBeTruthy()
    expect(within(card()).getByText('1 / 3')).toBeTruthy()
    expect(within(card()).getByRole('button', { name: 'PREVIOUS STEP' })).toBeTruthy()
    expect(within(card()).getByRole('button', { name: 'NEXT STEP' })).toBeTruthy()
  })

  it('follows the step ticks and wraps', () => {
    const api = mockBca({ overlay: { ticks: 1 } })
    const { rerender } = render(<OverlayApp />)
    expect(within(card()).getByText('2 / 3')).toBeTruthy()
    // the destination dropped last (Seraphim, letter C) is loaded first: its lines and footer
    expect(within(card()).getByText('C · SERAPHIM STATION')).toBeTruthy()
    expect(within(card()).getByText('Titanium · 2 × 32 SCU')).toBeTruthy()
    expect(within(card()).getByText('1 CONTRACT · 64 SCU')).toBeTruthy()
    vi.mocked(useBca).mockReturnValue({ ...api, overlay: { mode: 'playing', hidden: false, ticks: -1 } })
    rerender(<OverlayApp />)
    expect(within(card()).getByText('3 / 3')).toBeTruthy()
    expect(within(card()).getByText('B · RUIN STATION')).toBeTruthy()
  })

  it('a new stop starts on step 1', () => {
    const api = mockBca({ overlay: { ticks: 1 } })
    const { rerender } = render(<OverlayApp />)
    expect(within(card()).getByText('2 / 3')).toBeTruthy()
    // the route moved on to Ruin Station (one unload, then the loads for Seraphim) while the ticks stood at 5
    const [, drop] = planView().stops as [PlanStop, PlanStop]
    const stops: PlanStop[] = [
      { ...drop, locationId: 'ruin', drops: [line({ scu: 16, boxes: [16] })], picks: [line(c2)] },
      { ...drop, locationId: 'seraphim', drops: [line(c2)] }
    ]
    const plan = planView({ stops, nextStop: stops[0]!, hold: shipHold(stops) })
    vi.mocked(useBca).mockReturnValue({ ...api, plan, overlay: { mode: 'playing', hidden: false, ticks: 5 } })
    rerender(<OverlayApp />)
    expect(within(card()).getByText('1 / 2')).toBeTruthy()
    expect(within(card()).getByText('UNLOAD · 1 BOX')).toBeTruthy()
    // and the ticks go on from there
    vi.mocked(useBca).mockReturnValue({ ...api, plan, overlay: { mode: 'playing', hidden: false, ticks: 6 } })
    rerender(<OverlayApp />)
    expect(within(card()).getByText('2 / 2')).toBeTruthy()
  })

  it('one step shows no arrows', () => {
    mockBca({ plan: ruinPlan() })
    render(<OverlayApp />)
    expect(within(card()).getByText('UNLOAD · 1 BOX')).toBeTruthy()
    expect(within(card()).queryByRole('button', { name: 'PREVIOUS STEP' })).toBeNull()
    expect(within(card()).queryByRole('button', { name: 'NEXT STEP' })).toBeNull()
    expect(within(card()).queryByText(/\d+ \/ \d+/)).toBeNull()
  })

  it('with no steps the card shows only the canvas', () => {
    mockBca({ plan: planView({ stops: [], nextStop: null, hold: { ...holdViewOf([]), hold: ship } }) })
    render(<OverlayApp />)
    expect(within(bar()).getByText('NO ROUTE')).toBeTruthy()
    expect(within(card()).getByTestId('hold-canvas')).toBeTruthy()
    expect(within(card()).queryByRole('heading')).toBeNull()
  })

  it('hidden shows only the symbol', () => {
    mockBca({ overlay: { hidden: true } })
    render(<OverlayApp />)
    expect(screen.queryByText(BAR)).toBeNull()
    expect(screen.queryByTestId('hold-canvas')).toBeNull()
    expect(screen.queryByRole('region', { name: 'HOLD' })).toBeNull()
    expect(symbol()).toBeTruthy()
  })

  it('a piece switched off is not drawn', () => {
    mockBca({ settings: { bar: { ...OVERLAY_SETTINGS.bar, visible: false } } })
    render(<OverlayApp />)
    expect(screen.queryByText(BAR)).toBeNull()
    expect(card()).toBeTruthy()
  })

  it('playing uses the saved opacity; editing is opaque', () => {
    const api = mockBca({ settings: { opacity: 0.55 } })
    const { rerender } = render(<OverlayApp />)
    expect(bar().style.opacity).toBe('0.55')
    expect(card().style.opacity).toBe('0.55')
    expect(screen.queryByRole('button', { name: 'DRAG' })).toBeNull()
    expect(document.querySelector('.overlay-dim')).toBeNull()
    vi.mocked(useBca).mockReturnValue({ ...api, overlay: { mode: 'editing', hidden: false, ticks: 0 } })
    rerender(<OverlayApp />)
    expect(bar().style.opacity).toBe('1')
    expect(card().style.opacity).toBe('1')
    expect(bar().classList.contains('editing')).toBe(true)
    expect(screen.getAllByRole('button', { name: 'DRAG' })).toHaveLength(2)
    expect(document.querySelector('.overlay-dim')).not.toBeNull()
  })

  it('lights the selected step on the canvas', () => {
    const api = mockBca({ settings: { hologram: false } })
    render(<OverlayApp />)
    const props = lastCanvas()
    expect(props.bright).toEqual(['C0:0#0'])
    expect(props.highlight).toEqual({ 'C0:0#0': '1' })
    expect(props.dimOthers).toBe(true)
    expect(props.direction).toEqual(api.view!.camera)
    expect(props.hold.ship).toBe('Test')
    expect(props.hologram).toBeNull()
    // playing: the camera does not move from here
    expect(props.onDirection).toBeUndefined()
    expect(props.onMoveBox).toBeUndefined()
  })

  it('editing: the arrows step and the orbit turns the shared camera', async () => {
    const api = mockBca({ overlay: { mode: 'editing' } })
    render(<OverlayApp />)
    fireEvent.click(within(card()).getByRole('button', { name: 'NEXT STEP' }))
    expect(api.overlayStep).toHaveBeenLastCalledWith(1)
    fireEvent.click(within(card()).getByRole('button', { name: 'PREVIOUS STEP' }))
    expect(api.overlayStep).toHaveBeenLastCalledWith(-1)
    lastCanvas().onDirection!([0, 1, 0])
    expect(api.setCamera).toHaveBeenCalledWith([0, 1, 0])
    await waitFor(() => expect(api.setCamera).toHaveBeenCalledTimes(1))
  })

  it('the menu toggles a piece', async () => {
    const api = mockBca({ overlay: { mode: 'editing' } })
    render(<OverlayApp />)
    const menu = openMenu()
    fireEvent.click(within(menu).getByRole('menuitemcheckbox', { name: /^HOLD/ }))
    expect(api.updateSettings).toHaveBeenCalledTimes(1)
    expect(api.updateSettings).toHaveBeenCalledWith({ overlay: { card: { visible: false } } })
    fireEvent.click(within(menu).getByRole('menuitemcheckbox', { name: /^NEXT-STOP BAR/ }))
    expect(api.updateSettings).toHaveBeenLastCalledWith({ overlay: { bar: { visible: false } } })
    fireEvent.click(within(menu).getByRole('menuitemcheckbox', { name: /^HOLOGRAM/ }))
    expect(api.updateSettings).toHaveBeenLastCalledWith({ overlay: { hologram: false } })
    expect(api.updateSettings).toHaveBeenCalledTimes(3)
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('the opacity slider sends one change when let go', () => {
    const api = mockBca({ overlay: { mode: 'editing' } })
    render(<OverlayApp />)
    const slider = within(openMenu()).getByRole('slider', { name: 'OPACITY' }) as HTMLInputElement
    expect(slider.min).toBe('0.15')
    expect(slider.max).toBe('1')
    expect(slider.step).toBe('0.05')
    expect(slider.value).toBe('0.4')
    fireEvent.change(slider, { target: { value: '0.6' } })
    fireEvent.change(slider, { target: { value: '0.7' } })
    expect(api.updateSettings).not.toHaveBeenCalled()
    fireEvent.pointerUp(slider)
    expect(api.updateSettings).toHaveBeenCalledTimes(1)
    expect(api.updateSettings).toHaveBeenCalledWith({ overlay: { opacity: 0.7 } })
  })

  it('DONE leaves edit mode', () => {
    const api = mockBca({ overlay: { mode: 'editing' } })
    render(<OverlayApp />)
    fireEvent.click(within(openMenu()).getByRole('menuitem', { name: 'DONE' }))
    expect(api.overlayMode).toHaveBeenCalledWith('playing')
  })

  it('S / M / L set the card width', () => {
    const api = mockBca({ overlay: { mode: 'editing' } })
    render(<OverlayApp />)
    expect(within(card()).getByRole('button', { name: 'M' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(card()).getByRole('button', { name: 'L' }))
    expect(api.updateSettings).toHaveBeenCalledTimes(1)
    expect(api.updateSettings).toHaveBeenCalledWith({ overlay: { card: { width: 0.3 } } })
    fireEvent.click(within(card()).getByRole('button', { name: 'S' }))
    expect(api.updateSettings).toHaveBeenLastCalledWith({ overlay: { card: { width: 0.16 } } })
  })

  it('dragging a piece moves it while held and saves it once on release', () => {
    const api = mockBca({ overlay: { mode: 'editing' } })
    render(<OverlayApp />)
    const drag = within(bar()).getByRole('button', { name: 'DRAG' })
    // jsdom's window is 1024 × 768
    fireEvent.pointerDown(drag, { clientX: 512, clientY: 10, pointerId: 1, button: 0 })
    fireEvent.pointerMove(drag, { clientX: 412, clientY: 87, pointerId: 1 })
    const x = 0.5 - 100 / 1024
    const y = 0.012 + 77 / 768
    expect(pct(bar().style.left)).toBeCloseTo(x * 100, 4)
    expect(pct(bar().style.top)).toBeCloseTo(y * 100, 4)
    expect(api.updateSettings).not.toHaveBeenCalled()
    fireEvent.pointerUp(drag, { clientX: 412, clientY: 87, pointerId: 1 })
    expect(api.updateSettings).toHaveBeenCalledTimes(1)
    const patch = vi.mocked(api.updateSettings).mock.calls[0]![0]
    expect(Object.keys(patch.overlay!)).toEqual(['bar'])
    expect(patch.overlay!.bar).toEqual({ x: expect.closeTo(x, 6), y: expect.closeTo(y, 6) })
  })

  it('a drag past the edge is saved inside the display', () => {
    const api = mockBca({ overlay: { mode: 'editing' } })
    render(<OverlayApp />)
    const drag = within(card()).getByRole('button', { name: 'DRAG' })
    fireEvent.pointerDown(drag, { clientX: 900, clientY: 420, pointerId: 1, button: 0 })
    fireEvent.pointerMove(drag, { clientX: 1500, clientY: -400, pointerId: 1 })
    fireEvent.pointerUp(drag, { clientX: 1500, clientY: -400, pointerId: 1 })
    const patch = vi.mocked(api.updateSettings).mock.calls[0]![0]
    expect(patch.overlay!.card!.x).toBeCloseTo(1 - 0.22 / 2, 6)
    expect(patch.overlay!.card!.y).toBe(0)
  })

  it('the corner handle resizes the card within its bounds', () => {
    const api = mockBca({ overlay: { mode: 'editing' } })
    render(<OverlayApp />)
    const handle = within(card()).getByRole('button', { name: 'RESIZE' })
    fireEvent.pointerDown(handle, { clientX: 1000, clientY: 700, pointerId: 1, button: 0 })
    fireEvent.pointerMove(handle, { clientX: 2000, clientY: 700, pointerId: 1 })
    expect(pct(card().style.width)).toBeCloseTo(45, 4)
    fireEvent.pointerUp(handle, { clientX: 2000, clientY: 700, pointerId: 1 })
    expect(api.updateSettings).toHaveBeenCalledTimes(1)
    const patch = vi.mocked(api.updateSettings).mock.calls[0]![0]
    expect(patch.overlay!.card!.width).toBe(0.45)
    expect(patch.overlay!.card!.x! + 0.45 / 2).toBeLessThanOrEqual(1 + 1e-9)
  })

  it('NEXT STOP appears only while a stop is held and releases it', async () => {
    const api = mockBca({ overlay: { mode: 'editing' } })
    const { rerender } = render(<OverlayApp />)
    expect(within(openMenu()).queryByRole('menuitem', { name: 'NEXT STOP' })).toBeNull()
    const held: HeldStop = { locationId: 'everus', at: '2026-12-03T10:00:00.000Z', work: { locationId: 'everus', unload: [], load: [] } }
    vi.mocked(useBca).mockReturnValue({ ...api, view: { camera: null, held, arrivedSince: false } })
    rerender(<OverlayApp />)
    fireEvent.click(within(screen.getByRole('menu', { name: 'OVERLAY' })).getByRole('menuitem', { name: 'NEXT STOP' }))
    expect(api.releaseHeld).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('a refused change says so in edit mode', async () => {
    const api = mockBca({ overlay: { mode: 'editing' } })
    vi.mocked(api.updateSettings).mockRejectedValueOnce(new Error('OVERLAY SETTINGS CAN ONLY BE CHANGED ON THIS PC'))
    vi.mocked(api.overlayStep).mockResolvedValueOnce({ ok: false })
    render(<OverlayApp />)
    fireEvent.click(within(openMenu()).getByRole('menuitemcheckbox', { name: /^HOLD/ }))
    expect(await screen.findByText('OVERLAY SETTINGS CAN ONLY BE CHANGED ON THIS PC')).toBeTruthy()
    fireEvent.click(within(card()).getByRole('button', { name: 'NEXT STEP' }))
    expect(await screen.findByText('OVERLAY CONTROL REFUSED')).toBeTruthy()
  })

  it('a saved position off the display is drawn inside it', () => {
    mockBca({ settings: { card: { ...OVERLAY_SETTINGS.card, x: 1.4, y: -0.3 } } })
    render(<OverlayApp />)
    const style = card().style
    expect(pct(style.left)).toBeGreaterThanOrEqual(0)
    expect(pct(style.left) + pct(style.width)).toBeLessThanOrEqual(100 + 1e-9)
    expect(pct(style.width)).toBeCloseTo(22, 6)
    expect(pct(style.top)).toBe(0)
  })

  it('the symbol reports hover and asks for edit mode', () => {
    const api = mockBca()
    render(<OverlayApp />)
    fireEvent.pointerEnter(symbol())
    expect(api.overlayHover).toHaveBeenLastCalledWith(true)
    fireEvent.pointerLeave(symbol())
    expect(api.overlayHover).toHaveBeenLastCalledWith(false)
    fireEvent.click(symbol())
    expect(api.overlayMode).toHaveBeenCalledWith('editing')
    // playing: no menu
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('makes the page transparent', () => {
    mockBca()
    const { unmount } = render(<OverlayApp />)
    expect(document.body.classList.contains('overlay')).toBe(true)
    unmount()
    expect(document.body.classList.contains('overlay')).toBe(false)
  })
})

describe('main.tsx', () => {
  afterEach(() => {
    window.history.pushState({}, '', '/')
    document.getElementById('root')?.remove()
    vi.doUnmock('../../src/client/App')
    vi.doUnmock('../../src/client/overlay/OverlayApp')
    vi.resetModules()
  })

  const boot = async (path: string): Promise<HTMLElement> => {
    window.history.pushState({}, '', path)
    const root = document.createElement('div')
    root.id = 'root'
    document.body.appendChild(root)
    vi.resetModules()
    vi.doMock('../../src/client/App', () => ({ App: () => <p>APP SHELL</p> }))
    vi.doMock('../../src/client/overlay/OverlayApp', () => ({ OverlayApp: () => <p>OVERLAY PAGE</p> }))
    await import('../../src/client/main')
    return root
  }

  it('main.tsx picks the overlay on /overlay', async () => {
    const root = await boot('/overlay')
    await waitFor(() => expect(root.textContent).toBe('OVERLAY PAGE'))
  })

  it('main.tsx keeps the app everywhere else', async () => {
    const root = await boot('/')
    await waitFor(() => expect(root.textContent).toBe('APP SHELL'))
  })
})
