import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import css from '../../src/client/theme.css?raw'
import notices from '../../THIRD_PARTY_NOTICES.md?raw'
import type { HoloEntry } from '@core/hold/holoCalibration'
import type { BoxPlacement, HoldView, ShipHold } from '@core/hold/types'
import type { Command } from '@core/model/commands'
import type { PlanStop } from '@core/plan/buildPlan'
import { CAMERA_NOT_SHARED, HoldScreen } from '../../src/client/screens/HoldScreen'
import type { HoldCanvasProps } from '../../src/client/components/hold/HoldCanvas'
import { VIEW_DIR } from '../../src/client/components/hold/holdGeometry'
import { normalizeDirection, sameDirection, type CameraDirection } from '../../src/shared/camera'
import { useBca } from '../../src/client/BcaProvider'
import { useEscClose } from '../../src/client/nav/escClaim'
import { locationColorVar } from '../../src/client/components/locationColors'
import { objective } from '../builders'
import { bcaApi, contract, holdViewOf, line, planView } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

// three stays out of jsdom: the screen's canvas is a stub that records what it was given
const canvas = vi.hoisted(() => ({ props: [] as HoldCanvasProps[] }))
vi.mock('../../src/client/components/hold/LazyHoldCanvas', () => ({
  LazyHoldCanvas: (props: HoldCanvasProps) => {
    canvas.props.push(props)
    return <div data-testid="hold-canvas" />
  }
}))
const lastCanvas = (): HoldCanvasProps => canvas.props[canvas.props.length - 1]!

/** MORE ▾ at the head of the side column (hold cockpit), opened, and one of its items */
const moreItem = (name: string): HTMLElement => {
  if (!screen.queryByRole('menu', { name: 'More' })) fireEvent.click(screen.getByRole('button', { name: 'MORE ▾' }))
  return screen.getByRole('menuitem', { name })
}

const mockBca = (...args: Parameters<typeof bcaApi>): ReturnType<typeof bcaApi> => {
  const api = bcaApi(...args)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  canvas.props = []
})

const ship: ShipHold = {
  ship: 'Test', totalScu: 64, loadableScu: 64, layout: 'sccargo', anchored: false,
  bays: [{ id: 'bay', name: 'Bay', x: 0, y: 0, z: 0, w: 2, l: 16, h: 2, scu: 64, maxSize: null, group: 0, autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0] }]
}
const box16 = (boxId: string, z: number): BoxPlacement => ({ boxId, bayId: 'bay', x: 0, y: 0, z, w: 2, l: 4, h: 2, rotated: false })

const [pickStop, dropStop] = planView().stops as [PlanStop, PlanStop]
/** the next stop delivers three 16-SCU boxes of C1:0 (48 SCU aboard), then a stop picks 16 */
function dropThree(): { stops: PlanStop[]; hold: HoldView } {
  const stops = [
    { ...dropStop, drops: [line({ scu: 48, boxes: [16, 16, 16] })] },
    { ...pickStop, picks: [line({ scu: 16, boxes: [16] })] }
  ]
  return { stops, hold: holdViewOf(stops) }
}

/** the batch sent, its cargo commands without the stop visit tag (spec stop-advance §1) */
const commandsOf = (api: ReturnType<typeof bcaApi>): Command[] =>
  vi.mocked(api.sendBatch).mock.calls[0]![0].map((c) => (c.type === 'cargo.pickedUp' || c.type === 'cargo.delivered' ? (({ stop: _stop, ...rest }) => rest)(c) : c) as Command)
/** STOP COMPLETE asks FINISH first (spec stop-advance §3.1): DONE AS PLANNED, once armed, sends what is ticked */
async function stopComplete(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: /STOP COMPLETE/ }))
  const done = within(screen.getByRole('dialog', { name: 'STOP DONE' })).getByRole('button', { name: 'DONE AS PLANNED' })
  await waitFor(() => expect(done).toBeEnabled())
  fireEvent.click(done)
}
/** ▶: on the next stop it asks FINISH, whose SKIP previews the stop after; on a preview it moves on */
function previewNext(): void {
  const finish = screen.queryByRole('button', { name: 'Finish this stop' })
  if (!finish) return void fireEvent.click(screen.getByRole('button', { name: 'Next stop' }))
  fireEvent.click(finish)
  fireEvent.click(within(screen.getByRole('dialog', { name: 'STOP DONE' })).getByRole('button', { name: 'SKIP' }))
}
const region = (name: string): HTMLElement => screen.getByRole('region', { name })
/** opens every collapsed group of a list */
const openGroups = (name: string): void => {
  for (const b of within(region(name)).queryAllByRole('button', { expanded: false })) fireEvent.click(b)
}
/** the per-box checks of a list, its groups opened first */
const checkboxes = (name: string): HTMLInputElement[] => {
  openGroups(name)
  return within(region(name)).getAllByRole('checkbox', { name: /box/ }) as HTMLInputElement[]
}
const groupChecks = (name: string): HTMLInputElement[] => within(region(name)).getAllByRole('checkbox', { name: /group/ }) as HTMLInputElement[]

/** the next stop loads C1 (64 SCU, 4 × 16) for Seraphim and C2 (40 SCU: 24 + 8 + 8) for Everus, dropped in that order */
function twoDropOffs(): { stops: PlanStop[]; hold: HoldView } {
  const c2 = { contractId: 'C2', objectiveId: 'C2:0', scu: 40, boxes: [24, 8, 8], commodity: 'Gold' }
  const stops = [
    { ...pickStop, picks: [line(), line(c2)] },
    { ...dropStop, drops: [line()] },
    { ...dropStop, locationId: 'everus', drops: [line(c2)] }
  ]
  const hold = holdViewOf(stops)
  return { stops, hold: { ...hold, boxes: hold.boxes.map((b) => ({ ...b, destId: b.objectiveId === 'C2:0' ? 'everus' : 'seraphim' })) } }
}
const c2Contract = contract({ id: 'C2', title: 'CX-3000', objectives: [objective({ id: 'C2:0', scuTotal: 40, commodity: 'Gold', destination: 'everus' })] })

describe('HoldScreen', () => {
  it('STOP COMPLETE with two of three unload rows checked delivers the checked boxes only', async () => {
    const { stops, hold } = dropThree()
    const api = mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold }) }, { aboard: { 'C1:0': 48 } })
    render(<HoldScreen />)
    const rows = checkboxes('UNLOAD HERE')
    expect(rows).toHaveLength(3)
    fireEvent.click(rows[1]!)
    await stopComplete()
    expect(api.sendBatch).toHaveBeenCalledTimes(1)
    const cmds = commandsOf(api)
    expect(cmds.filter((c) => c.type === 'cargo.delivered')).toEqual([
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'C1:0', scu: 32, boxIds: ['C1:0#0', 'C1:0#2'] }
    ])
    expect(vi.mocked(api.sendBatch).mock.calls[0]![0].at(-1)).toMatchObject({ type: 'stop.done', place: 'seraphim' })
    await screen.findByRole('button', { name: /STOP COMPLETE/ })
  })

  it('checks every row by default; unchecking a LOAD row lowers the picked SCU by that box', async () => {
    const api = mockBca()
    render(<HoldScreen />)
    const rows = checkboxes('LOAD HERE')
    expect(rows).toHaveLength(4)
    expect(rows.every((r) => r.checked)).toBe(true)
    fireEvent.click(rows[3]!)
    expect(rows[3]!.checked).toBe(false)
    await stopComplete()
    expect(commandsOf(api).filter((c) => c.type === 'cargo.pickedUp')).toEqual([
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'C1:0', scu: 48, boxIds: ['C1:0#0', 'C1:0#1', 'C1:0#2'], placements: [] }
    ])
    await screen.findByRole('button', { name: /STOP COMPLETE/ })
  })

  it('a contract accepted mid-stop keeps the rows the owner unticked; its new rows start ticked', async () => {
    const api = mockBca()
    const { rerender } = render(<HoldScreen />)
    fireEvent.click(checkboxes('LOAD HERE')[1]!)
    // the plan changes under the open stop: a new contract loads two more boxes here
    const [pick, drop] = planView().stops as [PlanStop, PlanStop]
    const more = { ...pick, picks: [line(), line({ contractId: 'C2', objectiveId: 'C2:0', scu: 32, boxes: [16, 16] })] }
    const stops = [more, { ...drop, drops: [...drop.drops, line({ contractId: 'C2', objectiveId: 'C2:0', scu: 32, boxes: [16, 16] })] }]
    vi.mocked(useBca).mockReturnValue({ ...api, plan: planView({ stops, nextStop: more, hold: holdViewOf(stops) }) })
    rerender(<HoldScreen />)
    expect(checkboxes('LOAD HERE').map((r) => r.checked)).toEqual([true, false, true, true, true, true])
    await stopComplete()
    expect(commandsOf(api).filter((c) => c.type === 'cargo.pickedUp').map((c) => (c as { boxIds?: string[] }).boxIds)).toEqual([
      ['C1:0#0', 'C1:0#2', 'C1:0#3'],
      ['C2:0#0', 'C2:0#1']
    ])
    await screen.findByRole('button', { name: /STOP COMPLETE/ })
  })

  it('forgets an untick once the next stop no longer lists that box (ids move with the cargo)', () => {
    const api = mockBca()
    const { rerender } = render(<HoldScreen />)
    fireEvent.click(checkboxes('LOAD HERE')[1]!)
    const [, drop] = planView().stops as [PlanStop, PlanStop]
    vi.mocked(useBca).mockReturnValue({ ...api, plan: planView({ stops: [drop], nextStop: drop, hold: holdViewOf([drop]) }) })
    rerender(<HoldScreen />)
    vi.mocked(useBca).mockReturnValue(api)
    rerender(<HoldScreen />)
    expect(checkboxes('LOAD HERE').every((r) => r.checked)).toBe(true)
  })

  it('shows the slim header: stop number, location and elevator; no system line (hold cockpit)', () => {
    mockBca()
    render(<HoldScreen />)
    const header = screen.getByRole('banner')
    expect(header).toHaveTextContent('STOP 1 / 2')
    expect(header).toHaveTextContent('Port Tressler')
    expect(header).not.toHaveTextContent('STANTON')
    expect(within(header).getByLabelText('EXTERNAL FREIGHT ELEVATOR')).toBeInTheDocument()
  })

  it('PARTIAL TURN-IN steppers re-check whole boxes in order', async () => {
    const { stops, hold } = dropThree()
    const api = mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold }) }, { aboard: { 'C1:0': 48 } })
    render(<HoldScreen />)
    fireEvent.click(moreItem('PARTIAL TURN-IN'))
    const drawer = screen.getByRole('dialog', { name: 'Partial turn-in' })
    const delivered = within(drawer).getByRole('group', { name: /Delivered SCU/ })
    expect(within(delivered).getByTestId('stepper-value')).toHaveValue('48')
    fireEvent.click(within(delivered).getByRole('button', { name: 'Decrease' }))
    fireEvent.click(within(delivered).getByRole('button', { name: 'Confirm' }))
    expect(within(delivered).getByTestId('stepper-value')).toHaveValue('32')
    fireEvent.click(within(drawer).getByRole('button', { name: 'DONE' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(checkboxes('UNLOAD HERE').map((r) => r.checked)).toEqual([true, true, false])
    await stopComplete()
    expect(commandsOf(api).filter((c) => c.type === 'cargo.delivered')).toEqual([
      { type: 'cargo.delivered', origin: 'user', objectiveId: 'C1:0', scu: 32, boxIds: ['C1:0#0', 'C1:0#1'] }
    ])
    expect(api.send).not.toHaveBeenCalled()
    await screen.findByRole('button', { name: /STOP COMPLETE/ })
  })

  it('PARTIAL TURN-IN with mixed sizes steps through the amounts whole boxes make (32 + 8: 40, 32, 8, 0)', () => {
    const stops = [{ ...dropStop, drops: [line({ scu: 40, boxes: [32, 8] })] }]
    mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold: holdViewOf(stops) }) }, { aboard: { 'C1:0': 40 } })
    render(<HoldScreen />)
    fireEvent.click(moreItem('PARTIAL TURN-IN'))
    const delivered = within(screen.getByRole('dialog', { name: 'Partial turn-in' })).getByRole('group', { name: /Delivered SCU/ })
    const dec = within(delivered).getByRole('button', { name: 'Decrease' })
    fireEvent.click(dec)
    expect(within(delivered).getByTestId('stepper-value')).toHaveValue('32')
    fireEvent.click(dec)
    expect(within(delivered).getByTestId('stepper-value')).toHaveValue('8')
    fireEvent.click(within(delivered).getByRole('button', { name: 'Confirm' }))
    // only the 8-SCU box is ticked
    expect(checkboxes('UNLOAD HERE').map((r) => r.checked)).toEqual([false, true])
  })

  it('ADJUST ABOARD sends cargo.setAboard for the objective right away', async () => {
    const api = mockBca({}, { aboard: { 'C1:0': 32 } })
    render(<HoldScreen />)
    fireEvent.click(moreItem('ADJUST ABOARD'))
    const drawer = screen.getByRole('dialog', { name: 'Adjust aboard' })
    const stepper = within(drawer).getByRole('group', { name: /Aboard SCU Agricium/ })
    expect(within(stepper).getByTestId('stepper-value')).toHaveValue('32')
    fireEvent.click(within(stepper).getByRole('button', { name: 'Increase' }))
    fireEvent.click(within(stepper).getByRole('button', { name: 'Confirm' }))
    expect(api.send).toHaveBeenCalledWith({ type: 'cargo.setAboard', origin: 'user', objectiveId: 'C1:0', scu: 33 })
    expect(api.sendBatch).not.toHaveBeenCalled()
    await screen.findByRole('dialog', { name: 'Adjust aboard' })
  })

  it('ADJUST ABOARD lists every open objective, so a missed pickup can be entered from 0', async () => {
    const api = mockBca()
    render(<HoldScreen />)
    fireEvent.click(moreItem('ADJUST ABOARD'))
    const drawer = screen.getByRole('dialog', { name: 'Adjust aboard' })
    const stepper = within(drawer).getByRole('group', { name: /Aboard SCU Agricium/ })
    expect(within(stepper).getByTestId('stepper-value')).toHaveValue('0')
    fireEvent.click(within(stepper).getByRole('button', { name: 'Increase' }))
    fireEvent.click(within(stepper).getByRole('button', { name: 'Confirm' }))
    expect(api.send).toHaveBeenCalledWith({ type: 'cargo.setAboard', origin: 'user', objectiveId: 'C1:0', scu: 1 })
    await screen.findByRole('dialog', { name: 'Adjust aboard' })
  })

  it('ADJUST ABOARD keeps a row set to 0 visible while the drawer is open', async () => {
    const api = mockBca({}, { aboard: { 'C1:0': 1 } })
    const { rerender } = render(<HoldScreen />)
    fireEvent.click(moreItem('ADJUST ABOARD'))
    const stepper = within(screen.getByRole('dialog', { name: 'Adjust aboard' })).getByRole('group', { name: /Aboard SCU Agricium/ })
    fireEvent.click(within(stepper).getByRole('button', { name: 'Decrease' }))
    fireEvent.click(within(stepper).getByRole('button', { name: 'Confirm' }))
    expect(api.send).toHaveBeenCalledWith({ type: 'cargo.setAboard', origin: 'user', objectiveId: 'C1:0', scu: 0 })
    await screen.findByRole('dialog', { name: 'Adjust aboard' })
    // the server applies it: aboard is now 0
    mockBca({}, { aboard: { 'C1:0': 0 } })
    rerender(<HoldScreen />)
    const row = within(screen.getByRole('dialog', { name: 'Adjust aboard' })).getByRole('group', { name: /Aboard SCU Agricium/ })
    expect(within(row).getByTestId('stepper-value')).toHaveValue('0')
  })

  it('drawers take focus on open and close on Escape', () => {
    mockBca()
    render(<HoldScreen />)
    for (const [button, name] of [['ADJUST ABOARD', 'Adjust aboard'], ['PARTIAL TURN-IN', 'Partial turn-in']] as const) {
      fireEvent.click(moreItem(button))
      const drawer = screen.getByRole('dialog', { name })
      expect(drawer.contains(document.activeElement)).toBe(true)
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).toBeNull()
    }
  })

  it('Escape in a stepper with a pending edit cancels the edit, not the drawer', () => {
    mockBca()
    render(<HoldScreen />)
    fireEvent.click(moreItem('ADJUST ABOARD'))
    const stepper = within(screen.getByRole('dialog', { name: 'Adjust aboard' })).getByRole('group', { name: /Aboard SCU Agricium/ })
    fireEvent.click(within(stepper).getByRole('button', { name: 'Increase' }))
    fireEvent.keyDown(within(stepper).getByRole('button', { name: 'Increase' }), { key: 'Escape' })
    expect(screen.getByRole('dialog', { name: 'Adjust aboard' })).toBeInTheDocument()
    expect(within(stepper).getByTestId('stepper-value')).toHaveValue('0')
  })

  it('checkboxes name the group, or the box (its letter and number in the group) and commodity', () => {
    mockBca()
    render(<HoldScreen />)
    expect(screen.getByRole('checkbox', { name: 'Loaded group ? UNKNOWN DESTINATION' })).toBeInTheDocument()
    openGroups('LOAD HERE')
    expect(screen.getByRole('checkbox', { name: 'Loaded box ?1 Agricium' })).toBeInTheDocument()
  })

  it('renders a banner for every hold warning and no canvas without a ship', () => {
    const hold = { ...holdViewOf(planView().stops), warnings: ['NO SHIP SELECTED', "1 BOX DOESN'T FIT THE DELIVERY-ORDER LAYOUT AT SERAPHIM STATION"] }
    mockBca({ plan: planView({ hold }) })
    render(<HoldScreen />)
    // each warning banner also has its DISMISS (banner audit): the message is its text
    const alerts = screen.getAllByRole('alert').map((a) => a.querySelector('span')?.textContent)
    expect(alerts).toContain('NO SHIP SELECTED')
    expect(alerts).toContain("1 BOX DOESN'T FIT THE DELIVERY-ORDER LAYOUT AT SERAPHIM STATION")
    expect(screen.queryByTestId('hold-canvas')).toBeNull()
    // the checklists still work without a ship
    expect(checkboxes('LOAD HERE')).toHaveLength(4)
  })

  it('shows GRID NOT MAPPED as a banner alongside the canvas', () => {
    const hold = { ...holdViewOf(planView().stops), hold: { ...ship, layout: 'fallback' as const }, warnings: ['GRID NOT MAPPED'] }
    mockBca({ plan: planView({ hold }) })
    render(<HoldScreen />)
    expect(screen.getByRole('alert')).toHaveTextContent('GRID NOT MAPPED')
    expect(screen.getByTestId('hold-canvas')).toBeInTheDocument()
  })

  it('opens on WAITING FOR DATA and then shows the hold when the first snapshot arrives (HWC-R6: no hook after the guard)', () => {
    mockBca({ state: null, plan: null })
    const r = render(<HoldScreen />)
    expect(screen.getByText('WAITING FOR DATA…')).toBeInTheDocument()
    const { stops, hold } = dropThree()
    mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold: { ...hold, hold: ship } }) }, { aboard: { 'C1:0': 48 } })
    r.rerender(<HoldScreen />)
    expect(screen.queryByText('WAITING FOR DATA…')).toBeNull()
    expect(screen.getByRole('region', { name: 'UNLOAD HERE' })).toBeInTheDocument()
  })

  it('groups boxes without a spot in one red line per contract and destination, with a count (HWC)', () => {
    const { stops, hold } = dropThree()
    const initial = { placements: [box16('C1:0#0', 0)], offGrid: [], moveBack: [], unplaced: ['C1:0#1', 'C1:0#2'], concessions: [] }
    // the stop leaves one of them still without a spot: listed once, not again
    const steps = [{ ...hold.steps[0]!, unplaced: ['C1:0#2'] }, hold.steps[1]!]
    mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold: { ...hold, hold: ship, initial, steps } }) }, { aboard: { 'C1:0': 48 } })
    render(<HoldScreen />)
    const issues = screen.getByRole('list', { name: 'Hold issues' })
    const lines = within(issues).getAllByRole('listitem')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toHaveClass('red')
    expect(lines[0]).toHaveTextContent(/2 BOXES/)
    expect(lines[0]).toHaveTextContent('32 SCU')
    expect(lines[0]).toHaveTextContent(/DOESN'T FIT THE DELIVERY-ORDER LAYOUT/)
  })

  it('a seat-time concession is no warning while every unload can come out (HWC: no PEEL flood)', () => {
    const { stops, hold } = dropThree()
    // the planner conceded the boxes (peel, flank, dig), yet nothing rests on them: they all come out
    const concessions = [{ boxId: 'C1:0#0', kind: 'peel' as const }, { boxId: 'C1:0#1', kind: 'flank' as const }, { boxId: 'C1:0#2', kind: 'dig' as const }]
    const initial = { placements: [box16('C1:0#0', 0), box16('C1:0#1', 4), box16('C1:0#2', 8)], offGrid: [], moveBack: [], unplaced: [], concessions }
    const steps = [{ ...hold.steps[0]!, concessions }, hold.steps[1]!]
    mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold: { ...hold, hold: ship, initial, steps } }) }, { aboard: { 'C1:0': 48 } })
    render(<HoldScreen />)
    expect(screen.queryByRole('list', { name: 'Hold issues' })).toBeNull()
    expect(screen.queryByText(/PEEL|FLANK|DIG ·|OUT OF DELIVERY ORDER/)).toBeNull()
  })

  it('a really blocked unload is one amber line for its stop: AT <STOP>: LIFT OUT n BOXES FIRST (HWC)', () => {
    const { stops, hold } = dropThree()
    const tall: ShipHold = { ...ship, bays: [{ ...ship.bays[0]!, h: 4 }] }
    // two boxes staying aboard rest on two of the three deliveries
    const initial = {
      placements: [box16('C1:0#0', 0), box16('C1:0#1', 4), box16('C1:0#2', 8), { ...box16('X:0#0', 4), y: 2 }, { ...box16('X:0#1', 8), y: 2 }],
      offGrid: [], moveBack: [], unplaced: [], concessions: []
    }
    mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold: { ...hold, hold: tall, initial } }) }, { aboard: { 'C1:0': 48 } })
    render(<HoldScreen />)
    const lines = within(screen.getByRole('list', { name: 'Hold issues' })).getAllByRole('listitem')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toHaveClass('amber')
    expect(lines[0]!.textContent).toMatch(/^AT .+: LIFT OUT 2 BOXES FIRST/)
    // over the canvas in the cockpit overlay (absolute, lets drags through): never resizing the canvas (HWC-R7)
    expect(screen.getByRole('list', { name: 'Hold issues' }).closest('.hold-viewport .hold-overlay .hold-overlay-foot')).not.toBeNull()
    const overlay = /\n\.hold-overlay\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(overlay).toMatch(/position:\s*absolute/)
    expect(overlay).toMatch(/inset:\s*0/)
    expect(overlay).toMatch(/pointer-events:\s*none/)
    const rule = /\n\.hold-issues\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(rule).toMatch(/pointer-events:\s*none/)
  })

  it('3D: BEFORE shows the arrival hold with unload order; AFTER LOADING the planned hold; a tapped row is selected', async () => {
    const { stops, hold } = dropThree()
    const arrival = { placements: [box16('C1:0#0', 0), box16('C1:0#1', 4), box16('C1:0#2', 8)], offGrid: [], moveBack: [], unplaced: [], concessions: [] }
    const steps = [hold.steps[0]!, { ...hold.steps[1]!, placements: [box16('C1:0#3', 0)] }]
    const api = mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold: { ...hold, boxes: hold.boxes.map((b) => ({ ...b, destId: 'seraphim' })), hold: ship, initial: arrival, steps } }) }, { aboard: { 'C1:0': 48 } })
    render(<HoldScreen />)
    expect(lastCanvas().placements).toEqual(arrival.placements)
    // the unload badge is the pull order alone (1, 2, 3, as numbered in the UNLOAD rows): no group letter in 3D
    expect(lastCanvas().highlight).toEqual({ 'C1:0#0': '1', 'C1:0#1': '2', 'C1:0#2': '3' })
    expect(lastCanvas().dimOthers).toBe(true)
    expect(lastCanvas().view).toBe('iso')
    // a preset is the shared camera's: TOP asks the server, and the view follows when its direction comes back
    fireEvent.click(screen.getByRole('button', { name: 'TOP' }))
    expect(api.setCamera).toHaveBeenCalledTimes(1)
    // a row body selects its box
    // (each row also has its OFF-GRID toggle)
    openGroups('UNLOAD HERE')
    fireEvent.click(within(region('UNLOAD HERE')).getAllByRole('button', { pressed: false }).filter((b) => b.classList.contains('check-body'))[1]!)
    expect(lastCanvas().selected).toBe('C1:0#1')
    // dragging a box on the arrival view sends box.move
    const moved = box16('C1:0#0', 12)
    await act(async () => lastCanvas().onMoveBox!(moved))
    expect(api.send).toHaveBeenCalledWith({ type: 'box.move', origin: 'user', placement: moved })
    fireEvent.click(screen.getByRole('button', { name: 'AFTER LOADING' }))
    expect(lastCanvas().placements).toEqual([])
  })

  it('3D: AFTER LOADING highlights each load without a badge: its destination colour says where it goes', () => {
    const { stops, hold } = twoDropOffs()
    mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold: { ...hold, hold: ship } }) }, { contracts: { C1: contract(), C2: c2Contract } })
    render(<HoldScreen />)
    fireEvent.click(screen.getByRole('button', { name: 'AFTER LOADING' }))
    expect(lastCanvas().highlight).toEqual({
      'C1:0#0': '', 'C1:0#1': '', 'C1:0#2': '', 'C1:0#3': '',
      'C2:0#0': '', 'C2:0#1': '', 'C2:0#2': ''
    })
  })

  it('legend: 1 SQUARE = 1 SCU in the corner; a chip per destination on view, this stop first and NEXT', () => {
    const { stops, hold } = dropThree()
    const boxes = hold.boxes.map((b, i) => ({ ...b, destId: i === 0 ? 'tressler' : 'seraphim' }))
    const initial = { placements: [box16('C1:0#0', 0), box16('C1:0#1', 4), box16('C1:0#2', 8)], offGrid: [], moveBack: [], unplaced: [], concessions: [] }
    mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold: { ...hold, boxes, hold: ship, initial } }) }, { aboard: { 'C1:0': 48 } })
    render(<HoldScreen />)
    const legend = screen.getByRole('complementary', { name: 'Hold legend' })
    expect(legend).toHaveTextContent('1 SQUARE = 1 SCU')
    const keys = within(screen.getByRole('navigation', { name: 'Destinations' })).getAllByRole('button')
    // letter, destination, boxes: Seraphim is the route's first drop (unloaded here: NEXT); Port Tressler is never
    // dropped at, so it follows
    expect(keys.map((k) => k.textContent)).toEqual(['ASeraphim Station2NEXT', 'BPort Tressler1'])
    expect(keys[1]!.querySelector('.hold-chip-letter')).toHaveTextContent(/^B$/)
    const swatch = keys[1]!.querySelector('.hold-chip-swatch') as HTMLElement
    expect(swatch.style.background).toBe(locationColorVar('tressler'))
  })

  it('no legend without a ship', () => {
    mockBca()
    render(<HoldScreen />)
    expect(screen.queryByRole('complementary', { name: 'Hold legend' })).toBeNull()
  })

  it('checklists: bordered box-size pills, the unload total read like the load total, destinations in their own color', () => {
    const { stops, hold } = dropThree()
    const boxes = hold.boxes.map((b) => ({ ...b, destId: 'seraphim' }))
    mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold: { ...hold, boxes } }) }, { aboard: { 'C1:0': 48 } })
    render(<HoldScreen />)
    const unload = region('UNLOAD HERE')
    openGroups('UNLOAD HERE')
    const pills = within(unload).getAllByText('16 SCU')
    expect(pills).toHaveLength(3)
    expect(pills.every((p) => p.classList.contains('size-pill'))).toBe(true)
    const total = within(unload).getByText('48 SCU')
    expect(total).toHaveClass('checklist-total')
    // Polish 5 (audit 11): UNLOAD and LOAD totals share one treatment, no inline colour; only a zero is muted
    expect(total.style.color).toBe('')
    expect(total).not.toHaveClass('zero')
    expect(within(region('LOAD HERE')).getByText('0 SCU')).toHaveClass('checklist-total', 'zero')
  })

  it('a LOAD group shows its destination in its color; the load total stays bone', () => {
    const base = holdViewOf(planView().stops)
    mockBca({ plan: planView({ hold: { ...base, boxes: base.boxes.map((b) => ({ ...b, destId: 'seraphim' })) } }) })
    render(<HoldScreen />)
    const load = region('LOAD HERE')
    const dests = within(load).getAllByText('→ Seraphim Station')
    expect(dests).toHaveLength(1)
    expect(dests[0]!.style.color).toBe(locationColorVar('seraphim'))
    expect(within(load).getByText('64 SCU').style.color).toBe('')
  })

  it('LOAD HERE: one collapsed group per drop-off, lettered in drop order, with color bar, destination and sizes; tapping it opens its boxes', () => {
    const { stops, hold } = twoDropOffs()
    mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold }) }, { contracts: { C1: contract(), C2: c2Contract } })
    render(<HoldScreen />)
    const load = region('LOAD HERE')
    expect(load).toHaveTextContent('LOAD HERE · 7 BOXES · 104 SCU')
    // collapsed: no box rows yet
    expect(within(load).queryAllByRole('checkbox', { name: /box/ })).toHaveLength(0)
    const [a, b] = within(load).getAllByRole('button', { expanded: false })
    expect(a).toHaveTextContent('A→ Seraphim Station4× 16 SCU = 64 SCU · 4 BOXES')
    expect(b).toHaveTextContent('B→ Everus Harbor1× 24 SCU · 2× 8 = 40 SCU · 3 BOXES')
    expect((a!.querySelector('.group-letter') as HTMLElement).style.background).toBe(locationColorVar('seraphim'))
    expect((a!.closest('.check-group') as HTMLElement).style.borderLeftColor).toBe(locationColorVar('seraphim'))
    fireEvent.click(b!)
    expect(b).toHaveAttribute('aria-expanded', 'true')
    expect(within(load).getAllByRole('checkbox', { name: /box/ }).map((c) => c.getAttribute('aria-label'))).toEqual([
      'Loaded box B1 Gold', 'Loaded box B2 Gold', 'Loaded box B3 Gold'
    ])
    // a box row still opens its contract
    expect(within(load).getAllByRole('button', { name: 'Open contract CX-3000' })).toHaveLength(3)
    fireEvent.click(b!)
    expect(within(load).queryAllByRole('checkbox', { name: /box/ })).toHaveLength(0)
  })

  it('a group check ticks or unticks the whole group; a partly ticked group is indeterminate; STOP COMPLETE sends what is ticked', async () => {
    const { stops, hold } = twoDropOffs()
    const api = mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold }) }, { contracts: { C1: contract(), C2: c2Contract } })
    render(<HoldScreen />)
    const [a, b] = groupChecks('LOAD HERE')
    expect(a!.checked && b!.checked).toBe(true)
    // B unticked whole
    fireEvent.click(b!)
    expect(b!.checked).toBe(false)
    expect(b!.indeterminate).toBe(false)
    // one box of A unticked: A is partly ticked
    fireEvent.click(within(region('LOAD HERE')).getAllByRole('button', { expanded: false })[0]!)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Loaded box A2 Agricium' }))
    expect(a!.checked).toBe(false)
    expect(a!.indeterminate).toBe(true)
    // ticking B's group again ticks all of it, then one of its boxes goes back off
    fireEvent.click(b!)
    expect(b!.checked).toBe(true)
    openGroups('LOAD HERE')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Loaded box B1 Gold' }))
    expect(b!.indeterminate).toBe(true)
    await stopComplete()
    expect(commandsOf(api).filter((c) => c.type === 'cargo.pickedUp').map((c) => [c.objectiveId, (c as { boxIds?: string[] }).boxIds])).toEqual([
      ['C1:0', ['C1:0#0', 'C1:0#2', 'C1:0#3']],
      ['C2:0', ['C2:0#1', 'C2:0#2']]
    ])
    await screen.findByRole('button', { name: /STOP COMPLETE/ })
  })

  it('UNLOAD HERE groups the boxes by contract, in pull order, lettered by this stop', () => {
    const c2 = { contractId: 'C2', objectiveId: 'C2:0', scu: 16, boxes: [16], commodity: 'Gold' }
    const stops = [{ ...dropStop, drops: [line({ scu: 32, boxes: [16, 16] }), line(c2)] }]
    const base = holdViewOf(stops)
    const hold = { ...base, boxes: base.boxes.map((b) => ({ ...b, destId: 'seraphim' })) }
    mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold }) }, { contracts: { C1: contract(), C2: c2Contract }, aboard: { 'C1:0': 32, 'C2:0': 16 } })
    render(<HoldScreen />)
    const groups = within(region('UNLOAD HERE')).getAllByRole('button', { expanded: false })
    expect(groups.map((g) => g.textContent)).toEqual(['ACX-22912× 16 SCU = 32 SCU · 2 BOXES▸', 'ACX-30001× 16 SCU = 16 SCU · 1 BOX▸'])
    expect(groupChecks('UNLOAD HERE').map((c) => c.getAttribute('aria-label'))).toEqual(['Unloaded group A CX-2291', 'Unloaded group A CX-3000'])
    // the boxes keep their pull order, after this stop's letter (as on their 3D badges)
    expect(checkboxes('UNLOAD HERE').map((c) => c.getAttribute('aria-label'))).toEqual(['Unloaded box A1 Agricium', 'Unloaded box A2 Agricium', 'Unloaded box A3 Gold'])
  })

  it('a later stop arrives with the hold the previous stop leaves', () => {
    const base = holdViewOf(planView().stops)
    const left = [box16('C1:0#0', 0), box16('C1:0#1', 4)]
    mockBca({ plan: planView({ hold: { ...base, hold: ship, steps: [{ ...base.steps[0]!, placements: left }, base.steps[1]!] } }) })
    render(<HoldScreen />)
    previewNext()
    expect(lastCanvas().placements).toEqual(left)
  })

  describe('moving boxes (Polish 1 §9)', () => {
    const fine = (yes: boolean) => vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(any-pointer: fine)' ? yes : false }))
    afterEach(() => vi.unstubAllGlobals())

    /** the next stop loads C1 for Seraphim and C2 for Everus; K:0#1 is aboard and confirmed, K:0#0 aboard without a confirmed spot */
    function atPickup() {
      const { stops, hold } = twoDropOffs()
      const after = [box16('C2:0#0', 0), box16('C2:0#1', 4), box16('C2:0#2', 8), box16('C1:0#0', 12), { ...box16('K:0#0', 0), bayId: 'other' }, { ...box16('K:0#1', 4), bayId: 'other' }]
      const steps = [{ ...hold.steps[0]!, placements: after }, ...hold.steps.slice(1)]
      return { stops, hold: { ...hold, hold: ship, current: [{ ...box16('K:0#1', 4), bayId: 'other' }], steps } }
    }

    it('AFTER LOADING: only this stop\'s loads move, and a move pins them all in one batch: the moved box at its new spot, the others where they are shown', async () => {
      const { stops, hold } = atPickup()
      const api = mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold }) }, { contracts: { C1: contract(), C2: c2Contract } })
      render(<HoldScreen />)
      fireEvent.click(screen.getByRole('button', { name: 'AFTER LOADING' }))
      const c = lastCanvas()
      expect(c.onMoveBox).toBeDefined()
      expect([...c.movable!].sort()).toEqual([...hold.steps[0]!.load].sort())
      const moved = box16('C2:0#1', 12)
      await act(async () => c.onMoveBox!(moved))
      expect(api.send).not.toHaveBeenCalled()
      const batch = commandsOf(api)
      const loadsShown = hold.steps[0]!.placements.filter((p) => hold.steps[0]!.load.includes(p.boxId) && p.boxId !== 'C2:0#1')
      expect(batch).toEqual([...loadsShown, moved].map((placement) => ({ type: 'box.move', origin: 'user', placement })))
    })

    it('AFTER LOADING: a box rests only on carriers confirmed aboard or loaded here that stay as long (stays: the stop each leaves at)', () => {
      const { stops, hold } = atPickup()
      mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold }) }, { contracts: { C1: contract(), C2: c2Contract } })
      render(<HoldScreen />)
      fireEvent.click(screen.getByRole('button', { name: 'AFTER LOADING' }))
      // C1 drops at stop index 1, C2 at index 2; K:0#1 never on this route; K:0#0, not confirmed, carries nothing
      expect(lastCanvas().stays).toEqual({ 'C2:0#0': 2, 'C2:0#1': 2, 'C2:0#2': 2, 'C1:0#0': 1, 'K:0#1': Infinity })
    })

    it('BEFORE: every box moves on its own with box.move, as before; no stays rule', async () => {
      const { stops, hold } = atPickup()
      const api = mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold }) }, { contracts: { C1: contract(), C2: c2Contract } })
      render(<HoldScreen />)
      expect(lastCanvas().movable).toBeUndefined()
      expect(lastCanvas().stays).toBeUndefined()
      await act(async () => lastCanvas().onMoveBox!(box16('K:0#1', 0)))
      expect(api.send).toHaveBeenCalledWith({ type: 'box.move', origin: 'user', placement: box16('K:0#1', 0) })
    })

    it('no hint when nothing can be moved: AFTER LOADING at a stop that loads nothing, BEFORE with an empty hold', () => {
      fine(true)
      const { stops, hold } = dropThree()
      const arrival = { placements: [box16('C1:0#0', 0)], offGrid: [], moveBack: [], unplaced: [], concessions: [] }
      mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold: { ...hold, hold: ship, initial: arrival } }) }, { aboard: { 'C1:0': 48 } })
      const { unmount } = render(<HoldScreen />)
      expect(screen.getByText('DRAG A BOX TO WHERE YOU PUT IT')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'AFTER LOADING' }))
      expect(screen.queryByText('DRAG A BOX TO WHERE YOU PUT IT')).toBeNull()
      unmount()
      mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold: { ...hold, hold: ship } }) }, { aboard: { 'C1:0': 48 } })
      render(<HoldScreen />)
      expect(screen.queryByText('DRAG A BOX TO WHERE YOU PUT IT')).toBeNull()
    })

    it('the hold header says how to move a box: drag with a mouse, tap-tap on a touch screen; nothing in a preview', () => {
      fine(true)
      const base = holdViewOf(planView().stops)
      const aboard = { placements: [box16('K:0#0', 12)], offGrid: [], moveBack: [], unplaced: [], concessions: [] }
      const steps = [{ ...base.steps[0]!, placements: [box16('C1:0#0', 0)] }, base.steps[1]!]
      mockBca({ plan: planView({ hold: { ...base, hold: ship, initial: aboard, steps } }) })
      const { unmount } = render(<HoldScreen />)
      expect(screen.getByText('DRAG A BOX TO WHERE YOU PUT IT')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'AFTER LOADING' }))
      expect(screen.getByText('DRAG A BOX TO WHERE YOU PUT IT')).toBeInTheDocument()
      previewNext()
      expect(screen.queryByText(/DRAG A BOX|TAP A BOX/)).toBeNull()
      unmount()
      fine(false)
      render(<HoldScreen />)
      expect(screen.getByText('TAP A BOX, THEN ITS NEW SPOT')).toBeInTheDocument()
    })
  })

  it('arrows browse later stops as a read-only PREVIEW', () => {
    mockBca({ plan: planView({ hold: { ...holdViewOf(planView().stops), hold: ship } }) })
    render(<HoldScreen />)
    expect(screen.queryByText('PREVIEW')).toBeNull()
    previewNext()
    expect(screen.getByRole('banner')).toHaveTextContent('STOP 2 / 2')
    expect(screen.getByText('PREVIEW')).toBeInTheDocument()
    expect(checkboxes('UNLOAD HERE').every((r) => r.disabled)).toBe(true)
    expect(screen.queryByRole('button', { name: /STOP COMPLETE/ })).toBeNull()
    expect(moreItem('PARTIAL TURN-IN')).toBeDisabled()
    expect(lastCanvas().onMoveBox).toBeUndefined()
    fireEvent.click(screen.getByRole('button', { name: 'Previous stop (view only)' }))
    expect(screen.getByRole('banner')).toHaveTextContent('STOP 1 / 2')
  })

  it('shows the server error when STOP COMPLETE is rejected', async () => {
    mockBca({ sendBatch: vi.fn().mockResolvedValue({ ok: false, error: 'aboard would go negative' }) })
    render(<HoldScreen />)
    await stopComplete()
    expect(await screen.findByText('aboard would go negative')).toBeInTheDocument()
    // moving to another stop clears it
    previewNext()
    expect(screen.queryByText('aboard would go negative')).toBeNull()
  })

  it('without a hold step the stop is recorded by amount, as on Route (one STOP DONE rule, SA-R5)', async () => {
    const api = mockBca({ plan: planView({ hold: { ...holdViewOf(planView().stops), steps: [] } }) })
    render(<HoldScreen />)
    await stopComplete()
    expect(commandsOf(api).filter((c) => c.type === 'cargo.pickedUp')).toEqual([{ type: 'cargo.pickedUp', origin: 'user', objectiveId: 'C1:0', scu: 64 }])
  })

  it('after a confirm STOP COMPLETE and ▶ wait a moment, so a double tap never reaches the next stop (SA-R9)', async () => {
    const api = mockBca()
    render(<HoldScreen />)
    await stopComplete()
    expect(api.sendBatch).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.getByRole('button', { name: /STOP COMPLETE/ })).toBeDisabled())
    // ▶ is ignored during the wait: no check, no preview
    fireEvent.click(screen.getByRole('button', { name: 'Finish this stop' }))
    expect(screen.queryByRole('dialog', { name: 'STOP DONE' })).toBeNull()
    expect(screen.getByRole('banner')).toHaveTextContent('STOP 1 / 2')
  })

  it('the stop strip never paints earlier stops as done while previewing (spec §2.6)', () => {
    mockBca({ plan: planView({ hold: { ...holdViewOf(planView().stops), hold: ship } }) })
    const { container } = render(<HoldScreen />)
    previewNext()
    expect(container.querySelectorAll('.stop-strip li.past')).toHaveLength(0)
  })

  it('shows a calm empty state without stops', () => {
    mockBca({ plan: planView({ stops: [], nextStop: null, stopCount: 0, travelGm: 0, method: 'empty', hold: holdViewOf([]) }) }, { contracts: {} })
    render(<HoldScreen />)
    expect(screen.getByText('NO ACTIVE CONTRACTS')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /STOP COMPLETE/ })).toBeNull()
  })
})

describe('ship hologram (Polish 2 §3)', () => {
  const entry: HoloEntry = { slug: 'test-ship', verified: false, model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] }, grids: { bay: { x: 0, y: 0, z: 0, rotY: 0 } } }
  const fetchMock = vi.fn<typeof fetch>()
  beforeEach(() => {
    localStorage.removeItem('bca.hologram')
    fetchMock.mockReset()
    fetchMock.mockImplementation(async () => Response.json({ ships: { Test: entry }, overridden: [] }))
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())
  const withShip = (): void => {
    const { stops, hold } = dropThree()
    mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold: { ...hold, hold: ship } }) }, { aboard: { 'C1:0': 48 } })
  }

  it('a calibrated ship gets HOLOGRAM · ON, and its calibration goes to the canvas; OFF is remembered by this client', async () => {
    withShip()
    const { unmount } = render(<HoldScreen />)
    const toggle = await screen.findByRole('button', { name: 'HOLOGRAM · ON' })
    expect(lastCanvas().hologram).toEqual(entry)
    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: 'HOLOGRAM · OFF' })).toHaveAttribute('aria-pressed', 'false')
    expect(lastCanvas().hologram).toBeNull()
    unmount()
    render(<HoldScreen />)
    expect(await screen.findByRole('button', { name: 'HOLOGRAM · OFF' })).toBeInTheDocument()
  })

  it('a ship with no model has no toggle and no hologram: NO HOLOGRAM FOR THIS SHIP, muted, where the toggle would be', async () => {
    fetchMock.mockImplementation(async () => Response.json({ ships: {}, overridden: [], models: { Other: 'other-ship' } }))
    withShip()
    render(<HoldScreen />)
    expect(await screen.findByText('NO HOLOGRAM FOR THIS SHIP')).toHaveClass('hold-holo-none')
    expect(screen.queryByRole('button', { name: /HOLOGRAM/ })).toBeNull()
    expect(lastCanvas().hologram ?? null).toBeNull()
  })

  it('a ship with a model and no calibration gets the toggle and an estimate, tagged ESTIMATED', async () => {
    fetchMock.mockImplementation(async () => Response.json({ ships: {}, overridden: [], models: { Test: 'test-ship' } }))
    withShip()
    render(<HoldScreen />)
    const toggle = await screen.findByRole('button', { name: 'HOLOGRAM · ON' })
    expect(lastCanvas().hologram).toMatchObject({ slug: 'test-ship', source: 'estimate', seed: true })
    expect(screen.getByText('ESTIMATED · CALIBRATE IN SETTINGS')).toHaveClass('amber')
    // one seed per ship: the canvas makes the estimate once, not on every render
    const seed = lastCanvas().hologram
    act(() => lastCanvas().onHologram?.('ready'))
    expect(lastCanvas().hologram).toBe(seed)
    fireEvent.click(toggle)
    expect(screen.queryByText('ESTIMATED · CALIBRATE IN SETTINGS')).toBeNull()
    expect(screen.queryByText('NO HOLOGRAM FOR THIS SHIP')).toBeNull()
  })

  it('a hand calibration is not tagged ESTIMATED', async () => {
    withShip()
    render(<HoldScreen />)
    await screen.findByRole('button', { name: 'HOLOGRAM · ON' })
    expect(screen.queryByText('ESTIMATED · CALIBRATE IN SETTINGS')).toBeNull()
  })

  describe("FleetYards' grids", () => {
    const fyEntry = { slug: 'test-ship', verified: false, model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] }, grids: { bay: { x: 1, y: -2, z: 3, rotY: 0 } }, source: 'fleetyards' }
    const okView = {
      status: 'ok',
      reason: null,
      gameVersion: '4.10.3-live.1',
      fetchedAt: '2026-11-30T12:00:00.000Z',
      entry: fyEntry,
      fore: { face: 'z-', known: true },
      conflict: false,
      matched: [{ grid: 'bay', fleetyards: 'hardpoint_cargogrid' }],
      unmatchedGrids: [],
      unmatchedFleetyards: [],
      skipped: []
    }
    const serve = (calibration: object, grids: object): void => {
      fetchMock.mockImplementation(async (input) => (String(input).startsWith('/holo/grids/') ? Response.json(grids) : Response.json(calibration)))
    }

    it('place the hologram over an unverified hand calibration, tagged GRIDS: FLEETYARDS with the game version (muted)', async () => {
      serve({ ships: { Test: entry }, overridden: [] }, okView)
      withShip()
      render(<HoldScreen />)
      expect(await screen.findByText('GRIDS: FLEETYARDS · 4.10.3-live.1')).toHaveClass('hold-holo-source')
      expect(fetchMock).toHaveBeenCalledWith('/holo/grids/Test.json', expect.objectContaining({ credentials: 'same-origin' }))
      expect(lastCanvas().hologram).toMatchObject({ source: 'fleetyards', grids: fyEntry.grids, gameVersion: '4.10.3-live.1' })
      expect(screen.queryByText('ESTIMATED · CALIBRATE IN SETTINGS')).toBeNull()
      // the bow FleetYards' layout settles: a green FRONT
      expect(lastCanvas().hold.fore).toEqual({ face: 'z-', known: true })
    })

    it('settle FRONT with the hologram off too', async () => {
      localStorage.setItem('bca.hologram', 'off')
      serve({ ships: {}, overridden: [], models: { Test: 'test-ship' } }, okView)
      withShip()
      render(<HoldScreen />)
      await waitFor(() => expect(lastCanvas().hold.fore).toEqual({ face: 'z-', known: true }))
      expect(lastCanvas().hologram ?? null).toBeNull()
      expect(screen.queryByText(/GRIDS: FLEETYARDS/)).toBeNull()
    })

    it("say how many grids they place when not all; the rest are the estimate's", async () => {
      const two: ShipHold = { ...ship, bays: [ship.bays[0]!, { ...ship.bays[0]!, id: 'bay2', x: 4 }] }
      serve({ ships: {}, overridden: [], models: { Test: 'test-ship' } }, { ...okView, gameVersion: null, entry: { ...fyEntry, seed: true }, unmatchedGrids: ['bay2'] })
      const { stops, hold } = dropThree()
      mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold: { ...hold, hold: two } }) }, { aboard: { 'C1:0': 48 } })
      render(<HoldScreen />)
      expect(await screen.findByText('GRIDS: FLEETYARDS (1 OF 2)')).toBeInTheDocument()
      expect(lastCanvas().hologram).toMatchObject({ source: 'fleetyards', seed: true })
    })

    it("note, muted, when FleetYards' layout puts the bow where the grid markup does not (the markup's FRONT is kept)", async () => {
      serve({ ships: {}, overridden: [], models: { Test: 'test-ship' } }, { ...okView, conflict: true })
      withShip()
      render(<HoldScreen />)
      expect(await screen.findByText('FLEETYARDS BOW DIFFERS FROM THE GRID MARKUP · MARKUP KEPT')).toHaveClass('hold-holo-source')
    })

    it("say why they are not used when the estimate stands in for them (muted beside ESTIMATED)", async () => {
      serve({ ships: {}, overridden: [], models: { Test: 'test-ship' } }, { ...okView, status: 'unusable', reason: 'folded', entry: null, fore: null, matched: [] })
      withShip()
      render(<HoldScreen />)
      expect(await screen.findByText('FLEETYARDS GRIDS NOT USED · MODEL IN FOLDED FLIGHT POSE')).toHaveClass('hold-holo-source')
      expect(screen.getByText('ESTIMATED · CALIBRATE IN SETTINGS')).toBeInTheDocument()
      expect(lastCanvas().hologram).toMatchObject({ source: 'estimate', seed: true })
    })

    it("yield to the user's own calibration, FRONT included: FleetYards' bow never contradicts the hull drawn", async () => {
      // the user's hull is turned round: its nose is at the data's z+, FleetYards' layout says z-
      const mine = { ...entry, source: 'user', model: { scale: 1, rotation: [0, 180, 0], offset: [0, 0, 0] } }
      serve({ ships: { Test: mine }, overridden: ['Test'] }, okView)
      withShip()
      render(<HoldScreen />)
      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/holo/grids/Test.json', expect.anything()))
      await act(async () => {})
      expect(lastCanvas().hologram).toMatchObject({ source: 'user' })
      expect(screen.queryByText(/GRIDS: FLEETYARDS/)).toBeNull()
      expect(screen.queryByText(/FLEETYARDS GRIDS NOT USED/)).toBeNull()
      // the unsettled FRONT at the drawn hull's nose, not a green FRONT at its tail
      expect(lastCanvas().hold.fore).toEqual({ face: 'z+', known: false })
    })

    it("mark FleetYards' green FRONT over the user's calibration when the hull drawn agrees", async () => {
      serve({ ships: { Test: { ...entry, source: 'user' } }, overridden: ['Test'] }, okView)
      withShip()
      render(<HoldScreen />)
      await waitFor(() => expect(lastCanvas().hold.fore).toEqual({ face: 'z-', known: true }))
      expect(lastCanvas().hologram).toMatchObject({ source: 'user' })
    })
  })

  it('never credits FleetYards in the hold view (THIRD-PARTY NOTICES does), even with the hologram shown', async () => {
    withShip()
    render(<HoldScreen />)
    await screen.findByRole('button', { name: 'HOLOGRAM · ON' })
    act(() => lastCanvas().onHologram?.('ready'))
    expect(screen.queryByText(/Ship model:/)).toBeNull()
    expect(screen.queryByRole('link', { name: /FleetYards/ })).toBeNull()
    // the corner key keeps the scale alone, and lets pointers through to the canvas
    expect(screen.getByRole('complementary', { name: 'Hold legend' })).toHaveTextContent(/^1 SQUARE = 1 SCU$/)
    const rule = (selector: string): string => new RegExp(`${selector.replace(/[.[\]]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? ''
    expect(rule('.hold-legend')).toMatch(/pointer-events:\s*none/)
  })

  it('THIRD-PARTY NOTICES credits FleetYards.net for the hologram models, fetched at runtime and not redistributed', () => {
    expect(notices).toMatch(/## FleetYards\.net \(ship hologram models\)/)
    expect(notices).toMatch(/fetched at runtime/)
    expect(notices).toMatch(/does not redistribute/)
    expect(notices).not.toMatch(/hold legend credits/)
  })
})

describe('the shared hold camera', () => {
  const preset = (name: string): HTMLElement => within(screen.getByRole('group', { name: 'Camera' })).getByRole('button', { name })
  const pressed = (): string[] =>
    within(screen.getByRole('group', { name: 'Camera' }))
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-pressed') === 'true')
      .map((b) => b.textContent ?? '')
  /** the next stop with a ship's hold drawn, and the shared view given */
  const withCamera = (camera: CameraDirection | null): ReturnType<typeof bcaApi> => {
    const { stops, hold } = dropThree()
    return mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold: { ...hold, hold: ship } }), view: { camera, held: null, arrivedSince: false } }, { aboard: { 'C1:0': 48 } })
  }

  it('a preset button sends its direction', () => {
    const api = withCamera(null)
    render(<HoldScreen />)
    fireEvent.click(preset('TOP'))
    expect(api.setCamera).toHaveBeenCalledTimes(1)
    const [sent] = vi.mocked(api.setCamera).mock.calls[0]!
    expect(sameDirection(sent, normalizeDirection(VIEW_DIR.top)!)).toBe(true)
    // normalized: a unit vector the orbit controls can look along
    expect(Math.hypot(...sent)).toBeCloseTo(1)
  })

  it('a preset the server cannot take shows why', async () => {
    const api = withCamera(null)
    vi.mocked(api.setCamera).mockRejectedValueOnce(new Error('NOT CONNECTED'))
    render(<HoldScreen />)
    fireEvent.click(preset('TOP'))
    expect(await screen.findByText('NOT CONNECTED')).toBeInTheDocument()
    vi.mocked(api.setCamera).mockResolvedValueOnce({ ok: false, error: 'BAD DIRECTION' })
    fireEvent.click(preset('SIDE'))
    expect(await screen.findByText('BAD DIRECTION')).toBeInTheDocument()
    vi.mocked(api.setCamera).mockResolvedValueOnce({ ok: false })
    fireEvent.click(preset('ISO'))
    expect(await screen.findByText(CAMERA_NOT_SHARED)).toBeInTheDocument()
  })

  it('an orbit the server cannot take shows why', async () => {
    const api = withCamera([1, 0, 0])
    vi.mocked(api.setCamera).mockRejectedValueOnce(new Error('REQUEST TIMED OUT'))
    render(<HoldScreen />)
    act(() => lastCanvas().onDirection?.([0, 0, 1]))
    expect(await screen.findByText('REQUEST TIMED OUT')).toBeInTheDocument()
  })

  it('passes the shared camera to the canvas', () => {
    const api = withCamera([1, 0, 0])
    render(<HoldScreen />)
    expect(lastCanvas().direction).toEqual([1, 0, 0])
    // the owner's orbit goes back to the server as the shared direction
    lastCanvas().onDirection?.([0, 0, 1])
    expect(api.setCamera).toHaveBeenCalledWith([0, 0, 1])
  })

  it('marks no preset for a free angle', () => {
    withCamera(normalizeDirection([0.3, 0.3, -0.9]))
    const { unmount } = render(<HoldScreen />)
    expect(pressed()).toEqual([])
    unmount()
    // a preset's own direction marks it; no shared camera yet is ISO
    withCamera(normalizeDirection(VIEW_DIR.side))
    const side = render(<HoldScreen />)
    expect(pressed()).toEqual(['SIDE'])
    side.unmount()
    withCamera(null)
    render(<HoldScreen />)
    expect(pressed()).toEqual(['ISO'])
    expect(lastCanvas().direction).toBeNull()
  })
})

describe('hold cockpit: the side column tools and STOP COMPLETE', () => {
  const rule = (selector: string): string => new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css.replace(/\r\n/g, '\n'))?.[1] ?? ''

  it('has no bottom bar: UNDO and MORE ▾ head the side column, STOP COMPLETE is its sticky foot', () => {
    mockBca()
    const { container } = render(<HoldScreen />)
    expect(container.querySelector('.bottom-bar')).toBeNull()
    const side = container.querySelector('.hold-side')!
    const tools = side.firstElementChild!
    expect(tools).toHaveClass('hold-side-tools')
    expect(within(tools as HTMLElement).getByRole('button', { name: 'UNDO' })).toHaveClass('undo-button')
    expect(within(tools as HTMLElement).getByRole('button', { name: 'MORE ▾' })).toHaveAttribute('aria-expanded', 'false')
    const foot = side.lastElementChild!
    expect(foot).toHaveClass('hold-side-foot')
    expect(within(foot as HTMLElement).getByRole('button', { name: /STOP COMPLETE/ })).toHaveClass('primary', 'stop-complete', 'touch-target')
    expect(rule('.hold-side-foot')).toMatch(/position:\s*sticky/)
    expect(rule('.hold-side-foot')).toMatch(/bottom:\s*0/)
    expect(rule('.hold-side-foot .stop-complete')).toMatch(/width:\s*100%/)
    // the menu's buttons are touch targets
    expect(rule('.hold-more-menu button')).toMatch(/min-height:\s*var\(--touch\)/)
  })

  it('MORE ▾ opens a menu with PARTIAL TURN-IN and ADJUST ABOARD; a choice opens its drawer and closes the menu', () => {
    mockBca()
    render(<HoldScreen />)
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'MORE ▾' }))
    const menu = screen.getByRole('menu', { name: 'More' })
    expect(screen.getByRole('button', { name: 'MORE ▾' })).toHaveAttribute('aria-expanded', 'true')
    expect(within(menu).getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['PARTIAL TURN-IN', 'ADJUST ABOARD'])
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'PARTIAL TURN-IN' }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Partial turn-in' })).toBeInTheDocument()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    fireEvent.click(moreItem('ADJUST ABOARD'))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Adjust aboard' })).toBeInTheDocument()
  })

  it('MORE ▾ again, a press outside it and Esc close the menu; its Esc is claimed (no BCA menu, no side panel closed)', () => {
    mockBca()
    const panelClose = vi.fn()
    const Panel = (): null => {
      useEscClose(panelClose)
      return null
    }
    render(
      <>
        <Panel />
        <HoldScreen />
      </>
    )
    const more = screen.getByRole('button', { name: 'MORE ▾' })
    fireEvent.click(more)
    fireEvent.click(more)
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(more)
    fireEvent.pointerDown(screen.getByRole('banner'))
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(more)
    // a press inside the menu keeps it
    fireEvent.pointerDown(screen.getByRole('menuitem', { name: 'ADJUST ABOARD' }))
    expect(screen.getByRole('menu')).toHaveAttribute('data-esc-claim')
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    act(() => {
      more.dispatchEvent(esc)
    })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(esc.defaultPrevented).toBe(true)
    expect(panelClose).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(more)
    // closed, the next Esc is the panel's again
    fireEvent.keyDown(more, { key: 'Escape' })
    expect(panelClose).toHaveBeenCalledTimes(1)
  })

  it('PARTIAL TURN-IN is disabled with nothing to turn in at the stop; ADJUST ABOARD stays', () => {
    const stops = [{ ...dropStop, drops: [] }]
    mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold: holdViewOf(stops) }) })
    render(<HoldScreen />)
    expect(moreItem('PARTIAL TURN-IN')).toBeDisabled()
    expect(moreItem('ADJUST ABOARD')).toBeEnabled()
  })

  it('with no stop the empty screen keeps UNDO and MORE ▾ (ADJUST ABOARD only) and no STOP COMPLETE', () => {
    mockBca({ plan: planView({ stops: [], nextStop: null, hold: holdViewOf([]) }) })
    render(<HoldScreen />)
    expect(screen.getByRole('button', { name: 'UNDO' })).toBeInTheDocument()
    expect(moreItem('ADJUST ABOARD')).toBeEnabled()
    expect(screen.queryByRole('menuitem', { name: 'PARTIAL TURN-IN' })).toBeNull()
    expect(screen.queryByRole('button', { name: /STOP COMPLETE/ })).toBeNull()
  })

  it('the toolbar floats over the full-bleed canvas: one overlay that lets drags through; groups take the pointer', () => {
    mockBca({ plan: planView({ hold: { ...holdViewOf(planView().stops), hold: ship } }) })
    const { container } = render(<HoldScreen />)
    const stage = container.querySelector('.hold-stage')!
    expect(stage).toHaveClass('hold-cockpit')
    // the viewport is the stage's only child: no toolbar row, strip or legend column beside or above the canvas
    expect([...stage.children].map((c) => c.className)).toEqual(['hold-viewport'])
    const toolbar = container.querySelector('.hold-viewport .hold-overlay .hold-overlay-head .hold-toolbar')!
    expect([...toolbar.children].map((c) => c.getAttribute('aria-label') ?? c.textContent)).toEqual(['Camera', 'Hold phase', 'COLOR BYLOCATIONCARGO'])
    for (const group of toolbar.children) expect(group).toHaveClass('hold-float')
    expect(container.querySelector('.hold-overlay .hold-legend')).not.toBeNull()
    // the camera frames the hold below the toolbar band: its height (offsetTop + offsetHeight; 0 in jsdom) is given
    expect(lastCanvas().insetTop).toBe(0)
    expect(rule('.hold-stage.hold-cockpit')).toMatch(/padding:\s*1px/)
    expect(rule('.hold-cockpit .hold-canvas')).toMatch(/inset:\s*0/)
    expect(rule('.hold-overlay')).toMatch(/pointer-events:\s*none/)
    expect(rule('.hold-overlay :is(button, input, select, .tip-anchor)')).toMatch(/pointer-events:\s*auto/)
    expect(rule('.hold-float,\n.hold-float-line,\n.hold-overlay .cargo-strip,\n.hold-grids-source')).toMatch(/backdrop-filter/)
  })
})
