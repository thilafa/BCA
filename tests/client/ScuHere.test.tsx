import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Command } from '@core/model/commands'
import type { PickupLeg } from '@core/model/types'
import type { PlanStop } from '@core/plan/buildPlan'
import { HoldScreen } from '../../src/client/screens/HoldScreen'
import { useBca } from '../../src/client/BcaProvider'
import { stopCompleteCommands, allChecked } from '../../src/client/components/hold/holdModel'
import { legAmounts } from '@core/model/legs'
import { objective } from '../builders'
import { bcaApi, contract, holdViewOf, line, planView } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))
vi.mock('../../src/client/components/hold/LazyHoldCanvas', () => ({ LazyHoldCanvas: () => <div data-testid="hold-canvas" /> }))

const mockBca = (...args: Parameters<typeof bcaApi>): ReturnType<typeof bcaApi> => {
  const api = bcaApi(...args)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

beforeEach(() => vi.mocked(useBca).mockReset())

const leg = (id: string, location: string, scu: number | null = null): PickupLeg => ({ id, location, rawLocation: null, scu, source: 'log' })

/** M: 300 SCU of Gold over three pickups (Tressler, Everus, Seraphim) to Seraphim, boxes up to 16 */
const multi = (legs: PickupLeg[] = [leg('M:0~p0', 'tressler'), leg('M:0~p1', 'everus'), leg('M:0~p2', 'seraphim')]) =>
  contract({
    id: 'M',
    title: 'MULTI-1',
    maxBoxSize: 16,
    objectives: [objective({ id: 'M:0', commodity: 'Gold', scuTotal: 300, destination: 'seraphim', pickups: legs })]
  })

const stopAt = (locationId: string, over: Partial<PlanStop> = {}): PlanStop => ({
  locationId, picks: [], drops: [], loadAfter: 0, loadRange: { min: 0, max: 0 }, mayNotFit: false, loadPct: 0, hasElevator: true, legGm: 1, flags: [], ...over
})
const pick = (legId: string, scu: number, boxes: number[], estimated: boolean) =>
  line({ contractId: 'M', objectiveId: 'M:0', legId, commodity: 'Gold', scu, boxes, estimated })

/** the next stop is Tressler, picking `legId`'s planned SCU; then everything is dropped at Seraphim */
function mountAt(legs: PickupLeg[] | undefined, picks: PlanStop['picks'], state: Parameters<typeof bcaApi>[1] = {}) {
  const total = picks.reduce((a, l) => a + l.scu, 0)
  const stops = [
    stopAt('tressler', { picks, loadAfter: total }),
    stopAt('seraphim', { drops: total > 0 ? [line({ contractId: 'M', objectiveId: 'M:0', commodity: 'Gold', scu: total, boxes: picks.flatMap((l) => l.boxes) })] : [] })
  ]
  const api = mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold: holdViewOf(stops) }) }, { contracts: { M: multi(legs) }, ...state })
  render(<HoldScreen />)
  return api
}

const EST_100 = [16, 16, 16, 16, 16, 16, 4]
const card = (): HTMLElement => screen.getByRole('region', { name: 'SCU HERE?' })
const valueInput = (): HTMLInputElement => within(card()).getByRole('textbox', { name: /SCU here value/i }) as HTMLInputElement
const typeScu = (value: string): void => {
  fireEvent.change(valueInput(), { target: { value } })
  fireEvent.keyDown(valueInput(), { key: 'Enter' })
}

/** STOP COMPLETE (or not, when the check is open already), then the FINISH check's DONE AS PLANNED once it is armed */
async function finishOnHold(open = true): Promise<void> {
  if (open) fireEvent.click(screen.getByRole('button', { name: /STOP COMPLETE/ }))
  const done = within(screen.getByRole('dialog', { name: 'STOP DONE' })).getByRole('button', { name: 'DONE AS PLANNED' })
  await waitFor(() => expect(done).toBeEnabled())
  fireEvent.click(done)
}

describe('SCU HERE?', () => {
  it('shows the commodity, the contract and the estimate prefilled in amber', () => {
    mountAt(undefined, [pick('M:0~p0', 100, EST_100, true)])
    const c = card()
    expect(within(c).getByText('SCU HERE?')).toBeInTheDocument()
    expect(c).toHaveTextContent('Gold')
    expect(c).toHaveTextContent('MULTI-1')
    expect(valueInput()).toHaveValue('100')
    expect(within(c).getByTestId('scu-here-value')).toHaveClass('amber')
    expect(within(c).getByText('EST')).toHaveClass('amber')
    // steps: ±1 and the contract's largest box
    expect(within(c).getByRole('button', { name: 'Increase 16' })).toBeInTheDocument()
    expect(within(c).getByRole('button', { name: 'Increase' })).toBeInTheDocument()
    for (const b of within(c).getAllByRole('button')) expect(b).toHaveClass('touch-target')
  })

  it('CONFIRM 150 sends exactly the pickup with its leg, then the leg amount, in one batch (other work left at the stop)', () => {
    // another contract's 64 is also loaded here: the stop is not done
    const api = mountAt(undefined, [pick('M:0~p0', 100, EST_100, true), line()])
    typeScu('150')
    expect(within(card()).getByTestId('scu-here-value')).not.toHaveClass('amber')
    fireEvent.click(within(card()).getByRole('button', { name: 'CONFIRM' }))
    expect(api.send).not.toHaveBeenCalled()
    expect(api.sendBatch).toHaveBeenCalledTimes(1)
    const boxIds = EST_100.map((_, k) => `M:0~p0#${k}`)
    expect(vi.mocked(api.sendBatch).mock.calls[0]![0]).toEqual([
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 150, boxIds, placements: [], stop: { id: 'tressler#1' } },
      { type: 'leg.setScu', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 150 }
    ] satisfies Command[])
  })

  it('CONFIRM of the stop\'s last work also arrives there, as STOP COMPLETE does (MP-R17)', () => {
    const api = mountAt(undefined, [pick('M:0~p0', 100, EST_100, true)])
    typeScu('150')
    fireEvent.click(within(card()).getByRole('button', { name: 'CONFIRM' }))
    expect(vi.mocked(api.sendBatch).mock.calls[0]![0]).toEqual([
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 150, boxIds: EST_100.map((_, k) => `M:0~p0#${k}`), placements: [], stop: { id: 'tressler#1' } },
      { type: 'leg.setScu', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 150 },
      { type: 'stop.done', origin: 'user', id: 'tressler#1', place: 'tressler', start: true }
    ] satisfies Command[])
  })

  it('in manual order, that CONFIRM also drops the stop from the order, as STOP COMPLETE does (MP-R17)', () => {
    const api = mountAt(undefined, [pick('M:0~p0', 100, EST_100, true)], { manualOrder: ['tressler', 'seraphim'] })
    fireEvent.click(within(card()).getByRole('button', { name: 'CONFIRM' }))
    expect(vi.mocked(api.sendBatch).mock.calls[0]![0].slice(2)).toEqual([
      { type: 'route.setManualOrder', origin: 'user', order: ['seraphim'] },
      { type: 'stop.done', origin: 'user', id: 'tressler#1', place: 'tressler', start: true }
    ] satisfies Command[])
  })

  it('a stop with cargo to unload is not done by CONFIRM (MP-R17)', () => {
    const stops = [
      stopAt('tressler', { picks: [pick('M:0~p0', 100, EST_100, true)], drops: [line({ scu: 16, boxes: [16] })], loadAfter: 100 }),
      stopAt('seraphim', { drops: [line({ contractId: 'M', objectiveId: 'M:0', commodity: 'Gold', scu: 100, boxes: EST_100 })] })
    ]
    const api = mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold: holdViewOf(stops) }) }, { contracts: { M: multi(), C1: contract() }, aboard: { 'C1:0': 16 } })
    render(<HoldScreen />)
    fireEvent.click(within(card()).getByRole('button', { name: 'CONFIRM' }))
    expect(vi.mocked(api.sendBatch).mock.calls[0]![0].map((c) => c.type)).toEqual(['cargo.pickedUp', 'leg.setScu'])
  })

  it('a plan update keeps a typed amount; an untouched card follows the new estimate', () => {
    const at = (legs: PickupLeg[], scu: number) => {
      const stops = [stopAt('tressler', { picks: [pick('M:0~p0', scu, [scu], true), line()], loadAfter: scu + 64 })]
      mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold: holdViewOf(stops) }) }, { contracts: { M: multi(legs) } })
    }
    const before = [leg('M:0~p0', 'tressler'), leg('M:0~p1', 'everus'), leg('M:0~p2', 'seraphim')]
    // another device records 120 at Everus: the estimate here becomes 90
    const after = [leg('M:0~p0', 'tressler'), leg('M:0~p1', 'everus', 120), leg('M:0~p2', 'seraphim')]
    at(before, 100)
    const typed = render(<HoldScreen />)
    typeScu('150')
    at(after, 90)
    typed.rerender(<HoldScreen />)
    expect(valueInput()).toHaveValue('150')
    typed.unmount()
    at(before, 100)
    const untouched = render(<HoldScreen />)
    expect(valueInput()).toHaveValue('100')
    at(after, 90)
    untouched.rerender(<HoldScreen />)
    expect(valueInput()).toHaveValue('90')
  })

  it('CONFIRM below the estimate hints only the planned boxes that make up the amount', () => {
    const api = mountAt(undefined, [pick('M:0~p0', 100, EST_100, true)])
    typeScu('36')
    fireEvent.click(within(card()).getByRole('button', { name: 'CONFIRM' }))
    const [pickedUp] = vi.mocked(api.sendBatch).mock.calls[0]![0]
    expect(pickedUp).toMatchObject({ type: 'cargo.pickedUp', scu: 36, boxIds: ['M:0~p0#0', 'M:0~p0#1', 'M:0~p0#6'] })
  })

  it('an entry over the contract total shows the message in red and sends nothing', () => {
    const api = mountAt(undefined, [pick('M:0~p0', 100, EST_100, true)])
    typeScu('400')
    fireEvent.click(within(card()).getByRole('button', { name: 'CONFIRM' }))
    const alert = within(card()).getByRole('alert')
    expect(alert).toHaveTextContent('MORE THAN THE CONTRACT TOTAL (300 SCU)')
    expect(alert).toHaveClass('red-text')
    expect(api.send).not.toHaveBeenCalled()
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  it('counts the other pickups already known: 150 known elsewhere leaves 150 here', () => {
    const api = mountAt([leg('M:0~p0', 'tressler'), leg('M:0~p1', 'everus', 150), leg('M:0~p2', 'seraphim')], [pick('M:0~p0', 75, [16, 16, 16, 16, 8, 2, 1], true)])
    typeScu('151')
    fireEvent.click(within(card()).getByRole('button', { name: 'CONFIRM' }))
    expect(within(card()).getByRole('alert')).toHaveTextContent('MORE THAN THE CONTRACT TOTAL (300 SCU)')
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  it('NONE HERE with other work left at the stop sends only leg.setScu 0', () => {
    const api = mountAt(undefined, [pick('M:0~p0', 100, EST_100, true), line()])
    fireEvent.click(within(card()).getByRole('button', { name: 'NONE HERE' }))
    expect(vi.mocked(api.sendBatch).mock.calls[0]![0]).toEqual([{ type: 'leg.setScu', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 0 }])
    expect(api.send).not.toHaveBeenCalled()
  })

  it('NONE HERE on the stop\'s last work arrives there like a finishing CONFIRM (MP-R21)', () => {
    const api = mountAt(undefined, [pick('M:0~p0', 100, EST_100, true)], { manualOrder: ['tressler', 'seraphim'] })
    fireEvent.click(within(card()).getByRole('button', { name: 'NONE HERE' }))
    expect(vi.mocked(api.sendBatch).mock.calls[0]![0]).toEqual([
      { type: 'leg.setScu', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 0 },
      { type: 'route.setManualOrder', origin: 'user', order: ['seraphim'] },
      { type: 'stop.done', origin: 'user', id: 'tressler#1', place: 'tressler', start: true }
    ] satisfies Command[])
    expect(api.send).not.toHaveBeenCalled()
  })

  it('a deduced amount is prefilled plain, not amber', () => {
    mountAt([leg('M:0~p0', 'tressler'), leg('M:0~p1', 'everus', 150), leg('M:0~p2', 'seraphim', 120)], [pick('M:0~p0', 30, [16, 8, 4, 2], false)])
    expect(valueInput()).toHaveValue('30')
    expect(within(card()).getByTestId('scu-here-value')).not.toHaveClass('amber')
    const badge = within(card()).getByText('DEDUCED')
    expect(badge).not.toHaveClass('amber')
    expect(within(card()).queryByText('EST')).toBeNull()
    expect(within(card()).queryByText('NOTHING LEFT TO COLLECT?')).toBeNull()
  })

  it('a deduced 0 asks NOTHING LEFT TO COLLECT?, and CONFIRM 0 only records the amount', () => {
    // the other pickups already hold the whole total; the stop is visited for another contract's cargo
    const api = mountAt([leg('M:0~p0', 'tressler'), leg('M:0~p1', 'everus', 300)], [line()])
    expect(valueInput()).toHaveValue('0')
    expect(within(card()).getByText('NOTHING LEFT TO COLLECT?')).toHaveClass('amber')
    fireEvent.click(within(card()).getByRole('button', { name: 'CONFIRM' }))
    expect(vi.mocked(api.sendBatch).mock.calls[0]![0]).toEqual([{ type: 'leg.setScu', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 0 }])
  })

  it('is not asked for a known pickup', () => {
    mountAt([leg('M:0~p0', 'tressler', 100), leg('M:0~p1', 'everus'), leg('M:0~p2', 'seraphim')], [pick('M:0~p0', 100, EST_100, false)])
    expect(screen.queryByRole('region', { name: 'SCU HERE?' })).toBeNull()
  })

  it('is not asked for a single-pickup contract', () => {
    mockBca()
    render(<HoldScreen />)
    expect(screen.getByRole('region', { name: 'LOAD HERE' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'SCU HERE?' })).toBeNull()
  })

  it('is not asked for a leg already collected here', () => {
    mountAt(undefined, [pick('M:0~p0', 20, [16, 4], true)], { collected: { 'M:0~p0': 80 }, aboard: { 'M:0': 80 } })
    expect(screen.queryByRole('region', { name: 'SCU HERE?' })).toBeNull()
  })

  it('a server rejection of CONFIRM shows its text', async () => {
    const api = mountAt(undefined, [pick('M:0~p0', 100, EST_100, true)])
    vi.mocked(api.sendBatch).mockResolvedValue({ ok: false, error: 'picked up more than the objective total' })
    fireEvent.click(within(card()).getByRole('button', { name: 'CONFIRM' }))
    expect(await screen.findByText('picked up more than the objective total')).toBeInTheDocument()
  })
})

describe('STOP COMPLETE on a pickup with several legs', () => {
  it('credits the leg (legId) and records its deduced amount after the pickup', async () => {
    const DEDUCED_30 = [16, 8, 4, 2]
    const api = mountAt([leg('M:0~p0', 'tressler'), leg('M:0~p1', 'everus', 150), leg('M:0~p2', 'seraphim', 120)], [pick('M:0~p0', 30, DEDUCED_30, false)])
    await finishOnHold()
    const cmds = vi.mocked(api.sendBatch).mock.calls[0]![0]
    const types = cmds.map((c) => c.type)
    expect(cmds.filter((c) => c.type === 'cargo.pickedUp')).toEqual([
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 30, boxIds: DEDUCED_30.map((_, k) => `M:0~p0#${k}`), placements: [], stop: { id: 'tressler#1' } }
    ])
    expect(cmds).toContainEqual({ type: 'leg.setScu', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 30 })
    expect(types.indexOf('cargo.pickedUp')).toBeLessThan(types.indexOf('leg.setScu'))
    expect(types.indexOf('leg.setScu')).toBeLessThan(types.indexOf('stop.done'))
  })

  it('a partly loaded leg is credited but keeps its amount open', () => {
    const p = planView({ stops: [stopAt('tressler', { picks: [pick('M:0~p0', 100, EST_100, true)], loadAfter: 100 })] })
    const step = p.hold.steps[0]!
    const checks = { ...allChecked(step), load: step.load.slice(0, 2) }
    const cmds = stopCompleteCommands(step, p.stops[0]!, checks, 'tressler', { state: { ...bcaApi().state!, contracts: { M: multi() } }, hold: p.hold })
    expect(cmds.filter((c) => c.type === 'cargo.pickedUp')).toEqual([
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 32, boxIds: ['M:0~p0#0', 'M:0~p0#1'], placements: [] }
    ])
    expect(cmds.some((c) => c.type === 'leg.setScu')).toBe(false)
  })

  it('a single-pickup objective is unchanged: no leg id, no leg amount', () => {
    const p = planView()
    const step = p.hold.steps[0]!
    const cmds = stopCompleteCommands(step, p.stops[0]!, allChecked(step), 'tressler', { state: bcaApi().state!, hold: p.hold })
    expect(cmds.filter((c) => c.type === 'cargo.pickedUp')).toEqual([
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'C1:0', scu: 64, boxIds: ['C1:0#0', 'C1:0#1', 'C1:0#2', 'C1:0#3'], placements: [] }
    ])
    expect(cmds.some((c) => c.type === 'leg.setScu')).toBe(false)
  })
})

describe('STOP COMPLETE with a typed SCU HERE? amount (MP-R26)', () => {
  /** Tressler picks leg p0 (EST 100) and also unloads 16 of C1, so CONFIRM would not finish the stop (MP-R17) */
  function mountWithUnload() {
    const stops = [
      stopAt('tressler', { picks: [pick('M:0~p0', 100, EST_100, true)], drops: [line({ scu: 16, boxes: [16] })], loadAfter: 100 }),
      stopAt('seraphim', { drops: [line({ contractId: 'M', objectiveId: 'M:0', commodity: 'Gold', scu: 100, boxes: EST_100 })] })
    ]
    const api = mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold: holdViewOf(stops) }) }, { contracts: { M: multi(), C1: contract() }, aboard: { 'C1:0': 16 } })
    const view = render(<HoldScreen />)
    return { api, view, stops }
  }

  it('records the typed 150, not the estimate 100, exactly as CONFIRM would; the last leg is then DEDUCED 30', async () => {
    const { api } = mountWithUnload()
    typeScu('150')
    await finishOnHold()
    expect(api.sendBatch).toHaveBeenCalledTimes(1)
    const cmds = vi.mocked(api.sendBatch).mock.calls[0]![0]
    expect(cmds.filter((c) => c.type === 'cargo.pickedUp')).toEqual([
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 150, boxIds: EST_100.map((_, k) => `M:0~p0#${k}`), placements: [], stop: { id: 'tressler#1' } }
    ])
    expect(cmds.filter((c) => c.type === 'leg.setScu')).toEqual([{ type: 'leg.setScu', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 150 }])
    const types = cmds.map((c) => c.type)
    expect(types).toEqual(['cargo.delivered', 'cargo.pickedUp', 'leg.setScu', 'stop.done'])
    // with 150 recorded here and 120 at Everus, the last pickup is deduced 30 (not 80 from the estimate)
    const recorded = cmds.find((c) => c.type === 'leg.setScu')!
    const o = multi([leg('M:0~p0', 'tressler', recorded.type === 'leg.setScu' ? recorded.scu : null), leg('M:0~p1', 'everus', 120), leg('M:0~p2', 'seraphim')]).objectives[0]!
    expect(legAmounts(o)[2]).toEqual({ legId: 'M:0~p2', scu: 30, kind: 'deduced' })
  })

  it('a typed amount over the contract total blocks STOP COMPLETE with FIX SCU HERE FIRST', () => {
    const { api } = mountWithUnload()
    typeScu('400')
    // the card shows its red message as soon as the amount is entered
    expect(within(card()).getByRole('alert')).toHaveTextContent('MORE THAN THE CONTRACT TOTAL (300 SCU)')
    fireEvent.click(screen.getByRole('button', { name: /STOP COMPLETE/ }))
    expect(api.sendBatch).not.toHaveBeenCalled()
    expect(api.send).not.toHaveBeenCalled()
    const banner = screen.getAllByRole('alert').find((a) => a.querySelector('span')?.textContent === 'FIX SCU HERE FIRST')
    expect(banner).toBeDefined()
    expect(banner).toHaveClass('red')
  })

  it('a typed 0 records NONE HERE in the STOP COMPLETE batch: no pickup for that leg', async () => {
    const { api } = mountWithUnload()
    typeScu('0')
    await finishOnHold()
    const cmds = vi.mocked(api.sendBatch).mock.calls[0]![0]
    expect(cmds.map((c) => c.type)).toEqual(['cargo.delivered', 'leg.setScu', 'stop.done'])
    expect(cmds[1]).toEqual({ type: 'leg.setScu', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 0 })
  })

  it('without a typed amount STOP COMPLETE asks FINISH naming the estimate (EST); only DONE AS PLANNED records it (SA-R5)', async () => {
    const { api } = mountWithUnload()
    fireEvent.click(screen.getByRole('button', { name: /STOP COMPLETE/ }))
    expect(api.sendBatch).not.toHaveBeenCalled()
    const check = screen.getByRole('dialog', { name: 'STOP DONE' })
    expect(within(check).getByText('(EST)')).toHaveClass('amber')
    await finishOnHold(false)
    const cmds = vi.mocked(api.sendBatch).mock.calls[0]![0]
    expect(cmds).toContainEqual({ type: 'leg.setScu', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 100 })
  })

  it('a typed amount is forgotten once STOP COMPLETE sent it', async () => {
    const { api } = mountWithUnload()
    typeScu('150')
    await finishOnHold()
    expect(api.sendBatch).toHaveBeenCalledTimes(1)
    // the mock state does not move: the card is back on the estimate, not the sent amount
    await waitFor(() => expect(valueInput()).toHaveValue('100'))
  })
})

describe('SCU HERE? only where the plan loads the leg (M-1)', () => {
  it('a visit to the leg\'s place that does not load it shows no card; the visit that loads it does', () => {
    // drop-first: Tressler is visited first to unload C1, and later to collect M's leg there
    const stops = [
      stopAt('tressler', { drops: [line({ scu: 16, boxes: [16] })] }),
      stopAt('everus', { picks: [pick('M:0~p1', 100, EST_100, true)], loadAfter: 100 }),
      stopAt('tressler', { picks: [pick('M:0~p0', 100, EST_100, true)], loadAfter: 200 })
    ]
    mockBca({ plan: planView({ stops, nextStop: stops[0]!, hold: holdViewOf(stops) }) }, { contracts: { M: multi(), C1: contract() }, aboard: { 'C1:0': 16 } })
    const view = render(<HoldScreen />)
    expect(screen.queryByRole('region', { name: 'SCU HERE?' })).toBeNull()
    const later = stops.slice(2)
    mockBca({ plan: planView({ stops: later, nextStop: later[0]!, hold: holdViewOf(later) }) }, { contracts: { M: multi() } })
    view.rerender(<HoldScreen />)
    expect(valueInput()).toHaveValue('100')
  })
})
