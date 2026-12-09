import type { PickupLeg } from '@core/model/types'
import type { PlanStop } from '@core/plan/buildPlan'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ManifestScreen } from '../../src/client/screens/ManifestScreen'
import { addDraftLeg, removeDraftLeg, type ObjectiveDraft } from '../../src/client/components/manifest/contractDetailModel'
import { useBca } from '../../src/client/BcaProvider'
import { objective } from '../builders'
import { bcaApi, contract, line, planView } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const KEY = 'bca.manifestView'

const mockBca = (...args: Parameters<typeof bcaApi>): ReturnType<typeof bcaApi> => {
  const api = bcaApi(...args)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  localStorage.clear()
})

const leg = (n: number, scu: number | null = null, over: Partial<PickupLeg> = {}): PickupLeg => ({
  id: `C2:0~p${n}`,
  location: ['tressler', 'everus', 'seraphim'][n] ?? null,
  rawLocation: null,
  scu,
  source: 'log',
  ...over
})

/** 300 SCU of Agricium to Seraphim picked up at three places */
const multi = (legs: PickupLeg[] = [leg(0), leg(1), leg(2)]) =>
  contract({
    id: 'C2',
    title: 'CX-3000',
    reward: 480000,
    objectives: [objective({ id: 'C2:0', commodity: 'Agricium', scuTotal: 300, destination: 'seraphim', rawDestination: 'Seraphim Station', pickups: legs })]
  })

const stopAt = (locationId: string, over: Partial<PlanStop> = {}): PlanStop => ({ ...planView().stops[0]!, picks: [], drops: [], locationId, ...over })

/** route: Everus Harbor, Port Tressler, Seraphim Station */
const routed = () => {
  const stops = [
    stopAt('everus', { picks: [line({ contractId: 'C2', objectiveId: 'C2:0', legId: 'C2:0~p1', scu: 100, estimated: true })] }),
    stopAt('tressler', { picks: [line()] }),
    stopAt('seraphim', { drops: [line()] })
  ]
  return planView({ stops, nextStop: stops[1]!, stopCount: 3 })
}

const screenWith = (c = multi(), over: Parameters<typeof bcaApi>[0] = {}) => {
  const api = mockBca({ plan: routed(), ...over }, { contracts: { C1: contract(), [c.id]: c } })
  render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
  return api
}

/** a contract's card, expanded (every contract starts collapsed: tests/client/contractsCollapse.test.tsx) */
const card = (title: string): HTMLElement => {
  const found = screen.getByRole('group', { name: new RegExp(`^${title}`) })
  const toggle = within(found).getAllByRole('button')[0]!
  if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle)
  return found
}

describe('manifest view selector', () => {
  it('defaults to CONTRACTS and remembers the last choice', () => {
    mockBca()
    const first = render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const selector = screen.getByRole('group', { name: 'MANIFEST VIEW' })
    expect(within(selector).getByRole('button', { name: 'CONTRACTS' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(selector).getAllByRole('button')).toHaveLength(3)
    fireEvent.click(within(selector).getByRole('button', { name: 'PICKUPS' }))
    expect(localStorage.getItem(KEY)).toBe('pickups')
    first.unmount()
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(screen.getByRole('button', { name: 'PICKUPS' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'CONTRACTS' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('ignores a stored value it does not know', () => {
    localStorage.setItem(KEY, 'nonsense')
    mockBca()
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(screen.getByRole('button', { name: 'CONTRACTS' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('CONTRACTS view', () => {
  it('lists the pickups and the drop-off of a 3-pickup contract with EST badges', () => {
    const api = screenWith()
    const c = card('CX-3000')
    expect(within(c).getByText('480,000 aUEC')).toBeInTheDocument()
    expect(within(c).getByText('PLANNED')).toBeInTheDocument()
    const pickups = within(c).getAllByRole('row', { name: /^Pickup / })
    expect(pickups).toHaveLength(3)
    for (const [i, name] of ['Port Tressler', 'Everus Harbor', 'Seraphim Station'].entries()) {
      expect(within(pickups[i]!).getByText(name)).toBeInTheDocument()
      expect(within(pickups[i]!).getByText('Agricium')).toBeInTheDocument()
      expect(within(pickups[i]!).getByText('EST')).toHaveClass('amber')
      expect(pickups[i]).toHaveTextContent('100')
      expect(pickups[i]).toHaveTextContent('COLLECTED 0')
    }
    const drops = within(c).getAllByRole('row', { name: /^Drop-off / })
    expect(drops).toHaveLength(1)
    expect(drops[0]).toHaveTextContent('Seraphim Station')
    expect(drops[0]).toHaveTextContent('300')
    expect(drops[0]).toHaveTextContent('DELIVERED 0')
    fireEvent.click(within(c).getByRole('button', { name: 'EDIT' }))
    expect(api.openContractDetail).toHaveBeenCalledWith('C2')
  })

  it('shows DEDUCED for a lone unknown pickup, a plain amount when known and UNMATCHED when no location', () => {
    screenWith(multi([leg(0, 100), leg(1, 50), leg(2, null, { location: null, rawLocation: 'Somewhere' })]))
    const pickups = within(card('CX-3000')).getAllByRole('row', { name: /^Pickup / })
    expect(within(pickups[0]!).queryByText('EST')).toBeNull()
    expect(within(pickups[0]!).queryByText('DEDUCED')).toBeNull()
    expect(within(pickups[2]!).getByText('DEDUCED')).toHaveClass('amber')
    expect(pickups[2]).toHaveTextContent('150')
    expect(within(pickups[2]!).getByText('UNMATCHED')).toHaveClass('amber')
  })

  it('shows a contract with one pickup and one drop-off as one compact line each', () => {
    screenWith()
    const c = card('CX-2291')
    expect(within(c).getAllByRole('row', { name: /^Pickup / })).toHaveLength(1)
    expect(within(c).getAllByRole('row', { name: /^Drop-off / })).toHaveLength(1)
  })

  it('an inline SCU edit sends exactly one leg.setScu batch', async () => {
    const api = screenWith()
    const c = card('CX-3000')
    fireEvent.click(within(c).getByRole('button', { name: 'Edit SCU Agricium Port Tressler' }))
    fireEvent.change(within(c).getByLabelText('SCU Port Tressler'), { target: { value: '150' } })
    fireEvent.click(within(c).getByRole('button', { name: 'SET' }))
    expect(api.sendBatch).toHaveBeenCalledTimes(1)
    expect(api.sendBatch).toHaveBeenCalledWith([{ type: 'leg.setScu', origin: 'user', objectiveId: 'C2:0', legId: 'C2:0~p0', scu: 150 }])
    expect(api.send).not.toHaveBeenCalled()
    await within(c).findByRole('button', { name: 'Edit SCU Agricium Port Tressler' })
  })

  it('an over-total edit shows the message in red and sends nothing', () => {
    const api = screenWith()
    const c = card('CX-3000')
    fireEvent.click(within(c).getByRole('button', { name: 'Edit SCU Agricium Port Tressler' }))
    fireEvent.change(within(c).getByLabelText('SCU Port Tressler'), { target: { value: '301' } })
    fireEvent.click(within(c).getByRole('button', { name: 'SET' }))
    expect(within(c).getByText('MORE THAN THE CONTRACT TOTAL (300 SCU)')).toHaveClass('red')
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  it('shows a rejected edit inline', async () => {
    screenWith(multi(), { sendBatch: vi.fn().mockResolvedValue({ ok: false, error: 'pickup is locked' }) })
    const c = card('CX-3000')
    fireEvent.click(within(c).getByRole('button', { name: 'Edit SCU Agricium Port Tressler' }))
    fireEvent.change(within(c).getByLabelText('SCU Port Tressler'), { target: { value: '50' } })
    fireEvent.click(within(c).getByRole('button', { name: 'SET' }))
    expect(await within(c).findByText('pickup is locked')).toHaveClass('red')
  })
})

describe('contract status pill', () => {
  const pill = (c: ReturnType<typeof multi>, state: Parameters<typeof bcaApi>[1] = {}) => {
    mockBca({ plan: routed() }, { contracts: { C2: c }, ...state })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    return within(card('CX-3000'))
  }
  const user = { origin: 'user' as const, at: '2026-11-26T11:00:00.000Z' }

  it('is EDITED (amber) when the owner corrected a leg amount of a log contract', () => {
    const c = { ...multi(), provenance: { 'objectives.C2:0.pickups.C2:0~p0.scu': user } }
    expect(pill(c).getByText('EDITED')).toHaveClass('edited')
  })

  it('is EDITED for an objective field, PLANNED when nothing was edited, and ABOARD wins over EDITED', () => {
    expect(pill({ ...multi(), provenance: { 'objectives.C2:0.scuTotal': user } }).getByText('EDITED')).toBeInTheDocument()
    cleanup()
    expect(pill(multi()).getByText('PLANNED')).toBeInTheDocument()
  })

  it('stays ABOARD when edited and cargo is aboard; a hand-made contract is never EDITED', () => {
    const c = { ...multi(), provenance: { 'objectives.C2:0.pickups.C2:0~p0.scu': user } }
    expect(pill(c, { aboard: { 'C2:0': 10 } }).getByText('ABOARD')).toBeInTheDocument()
    cleanup()
    expect(pill({ ...c, origin: 'user' }).getByText('PLANNED')).toBeInTheDocument()
  })
})

describe('CONTRACTS view with the screen state', () => {
  it('shows units on pickups and drop-offs, the recalculation banner after an edit, and UNDO', async () => {
    const api = mockBca({ plan: routed() }, { contracts: { C1: contract(), C2: multi() } })
    const { rerender } = render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const c = card('CX-3000')
    for (const r of [...within(c).getAllByRole('row', { name: /^Pickup / }), ...within(c).getAllByRole('row', { name: /^Drop-off / })]) {
      expect(r).toHaveTextContent(/\d+\s*SCU/)
    }
    fireEvent.click(within(c).getByRole('button', { name: 'Edit SCU Agricium Port Tressler' }))
    fireEvent.change(within(c).getByLabelText('SCU Port Tressler'), { target: { value: '150' } })
    await act(async () => {
      fireEvent.keyDown(within(c).getByLabelText('SCU Port Tressler'), { key: 'Enter' })
    })
    expect(api.sendBatch).toHaveBeenCalledTimes(1)
    const next = routed()
    vi.mocked(useBca).mockReturnValue({ ...api, plan: { ...next, stops: [next.stops[1]!, next.stops[0]!, next.stops[2]!], travelGm: next.travelGm + 5 } })
    rerender(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(screen.getByRole('status')).toHaveTextContent('ROUTE RECALCULATED')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'UNDO' }))
    })
    expect(api.undo).toHaveBeenCalled()
  })

  it('Escape cancels the inline editor and sends nothing', () => {
    const api = screenWith()
    const c = card('CX-3000')
    fireEvent.click(within(c).getByRole('button', { name: 'Edit SCU Agricium Port Tressler' }))
    fireEvent.keyDown(within(c).getByLabelText('SCU Port Tressler'), { key: 'Escape' })
    expect(within(c).queryByLabelText('SCU Port Tressler')).toBeNull()
    expect(api.sendBatch).not.toHaveBeenCalled()
  })
})

describe('PICKUPS view', () => {
  beforeEach(() => localStorage.setItem(KEY, 'pickups'))

  it('groups by pickup location in route order with totals and destination chips', () => {
    screenWith()
    const groups = screen.getAllByRole('region').filter((r) => /TO COLLECT/.test(r.getAttribute('aria-label') ?? ''))
    const headings = groups.map((g) => within(g).getByRole('heading', { level: 2 }).textContent)
    expect(headings).toEqual(['Everus Harbor', 'Port Tressler', 'Seraphim Station'])
    const everus = screen.getByRole('region', { name: 'Everus Harbor · TO COLLECT 100 SCU' })
    // the header total and the row amount both carry the badge
    const badges = within(everus).getAllByText('EST')
    expect(badges).toHaveLength(2)
    for (const b of badges) expect(b).toHaveClass('amber')
    expect(within(everus).getByLabelText('EXTERNAL FREIGHT ELEVATOR')).toBeInTheDocument()
    const row = within(everus).getByRole('row', { name: /CX-3000/ })
    expect(row).toHaveTextContent('Agricium')
    expect(row).toHaveTextContent('100')
    const chip = within(row).getByText('→ Seraphim Station')
    expect(chip).toHaveClass('dest-chip')
    expect(chip.getAttribute('style')).toContain('--tag')
    // the chip ellipsizes a long name: the full one is in its title
    expect(chip).toHaveAttribute('title', 'Seraphim Station')
    const tressler = screen.getByRole('region', { name: 'Port Tressler · TO COLLECT 164 SCU' })
    expect(within(tressler).getAllByRole('row', { name: /CX-/ })).toHaveLength(2)
    expect(within(tressler).getByRole('heading', { level: 2 })).toHaveClass('next')
    expect(within(everus).getByRole('heading', { level: 2 })).not.toHaveClass('next')
    expect(screen.queryByText('UNMATCHED PICKUP')).toBeNull()
  })

  it('lists legs without a location in an amber UNMATCHED PICKUP group', () => {
    screenWith(multi([leg(0, 100), leg(1, 100), leg(2, null, { location: null, rawLocation: 'Somewhere' })]))
    const first = screen.getAllByRole('region').find((r) => /TO COLLECT/.test(r.getAttribute('aria-label') ?? ''))!
    expect(within(first).getByRole('heading', { level: 2 })).toHaveTextContent('UNMATCHED PICKUP')
    const group = screen.getByRole('region', { name: 'UNMATCHED PICKUP · TO COLLECT 100 SCU' })
    expect(within(group).getByRole('heading', { level: 2 })).toHaveClass('amber')
    expect(within(group).getByRole('row', { name: /CX-3000/ })).toBeInTheDocument()
  })

  it('leaves out cargo that is already collected', () => {
    mockBca({ plan: routed() }, { collected: { 'C1:0~p0': 64 }, aboard: { 'C1:0': 64 } })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(screen.queryByRole('region', { name: /Port Tressler/ })).toBeNull()
  })
})

describe('DROP-OFFS view', () => {
  it('keeps the destination layout', () => {
    localStorage.setItem(KEY, 'dropoffs')
    screenWith()
    expect(screen.getByRole('region', { name: 'Seraphim Station · 2 CONTRACTS · 364 SCU' })).toBeInTheDocument()
    expect(screen.queryByText(/TO COLLECT/)).toBeNull()
    expect(screen.getByRole('columnheader', { name: 'STATUS' })).toBeInTheDocument()
  })
})

describe('draft leg ids', () => {
  it('stay unique through add, add, remove, add', () => {
    let d: ObjectiveDraft = { legs: [], removed: [], nextNew: 0 }
    d = addDraftLeg(d)
    d = addDraftLeg(d)
    d = removeDraftLeg(d, d.legs[0]!.id)
    d = addDraftLeg(d)
    const ids = d.legs.map((l) => l.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toHaveLength(2)
  })
})
