import css from '../../src/client/theme.css?raw'
import type { PickupLeg } from '@core/model/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ContractDetail } from '../../src/client/components/manifest/ContractDetail'
import { ManifestScreen } from '../../src/client/screens/ManifestScreen'
import { QuickFix } from '../../src/client/components/QuickFix'
import { StopList } from '../../src/client/components/route/StopList'
import { StopChecklist } from '../../src/client/components/hold/StopChecklist'
import { useBca } from '../../src/client/BcaProvider'
import { objective } from '../builders'
import { bcaApi, contract, diff, LOCATIONS, planView } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', async (orig) => ({ ...(await orig<object>()), useBca: vi.fn() }))

const mockBca = (...args: Parameters<typeof bcaApi>): ReturnType<typeof bcaApi> => {
  const api = bcaApi(...args)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

/** type a total into the SCU field and commit it with Enter */
const typeTotal = (n: number): void => {
  const input = screen.getByRole('textbox', { name: 'SCU value' })
  fireEvent.change(input, { target: { value: String(n) } })
  fireEvent.keyDown(input, { key: 'Enter' })
}

beforeEach(() => vi.mocked(useBca).mockReset())

/** the declarations of every top-level rule whose selector list includes exactly `selector`, merged in order (as in polish5Design) */
function decls(selector: string): Record<string, string> {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@(?:media|container)[^{]*\{(?:[^{}]*\{[^}]*\})*\s*\}/g, '')
  const out: Record<string, string> = {}
  const re = /([^{}]+)\{([^}]*)\}/g
  for (let m = re.exec(source); m; m = re.exec(source)) {
    if (!m[1]!.split(',').some((s) => s.trim() === selector)) continue
    for (const decl of m[2]!.split(';')) {
      const [prop, ...value] = decl.split(':')
      if (prop && value.length > 0) out[prop.trim()] = value.join(':').trim()
    }
  }
  return out
}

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

const open = (c = multi(), state: Parameters<typeof bcaApi>[1] = {}, over: Parameters<typeof bcaApi>[0] = {}) => {
  const api = mockBca(over, { contracts: { [c.id]: c }, ...state })
  const onClose = vi.fn()
  const view = render(<ContractDetail contractId={c.id} onClose={onClose} />)
  return { api, onClose, view }
}

const row = (n: number): HTMLElement => screen.getByRole('row', { name: `Pickup ${n}` })
const setScu = (n: number, value: string): void => void fireEvent.change(screen.getByLabelText(`Pickup ${n} SCU`), { target: { value } })

describe('ContractDetail', () => {
  it('shows the title, the reward and one amber EST row per unknown pickup', () => {
    open()
    expect(screen.getByRole('dialog', { name: /CX-3000/ })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'TITLE' })).toHaveValue('CX-3000')
    expect(screen.getByRole('textbox', { name: 'REWARD' })).toHaveValue('480,000')
    expect(screen.getAllByRole('row', { name: /^Pickup \d$/ })).toHaveLength(3)
    for (const n of [1, 2, 3]) {
      const badge = within(row(n)).getByText('EST')
      expect(badge).toHaveClass('amber')
      expect(row(n)).toHaveTextContent('100')
    }
    expect(within(row(1)).getByText('Port Tressler')).toBeInTheDocument()
  })

  it('a contract with no reward shows a muted dash, not a question mark', () => {
    open({ ...multi(), reward: null })
    const reward = screen.getByRole('textbox', { name: 'REWARD' })
    expect(reward).toHaveValue('')
    expect(reward).toHaveAttribute('placeholder', '—')
    expect(screen.queryByText(/\?/)).toBeNull()
  })

  it("a place that stands in for the game's location placeholder has a small amber note", () => {
    const nyx = { ...LOCATIONS[0]!, id: 'nyx-pyro', name: 'Nyx Gateway (Pyro)', system: 'pyro' as const }
    const c = contract({
      id: 'C2',
      title: 'CX-3000',
      objectives: [
        objective({
          id: 'C2:0',
          commodity: 'Agricium',
          scuTotal: 300,
          destination: 'nyx-pyro',
          rawDestination: 'Locationname',
          pickups: [leg(0, null, { location: 'nyx-pyro', rawLocation: 'location' }), leg(1), leg(2, null, { rawLocation: 'location' })]
        })
      ]
    })
    open(c, {}, { locations: [...LOCATIONS, nyx] })
    expect(within(row(1)).getByText('≈ NYX GATEWAY (GAME TEXT PLACEHOLDER)')).toHaveClass('amber')
    // the owner put another place there: no note
    expect(within(row(3)).queryByText(/GAME TEXT PLACEHOLDER/)).toBeNull()
    expect(within(screen.getByRole('table', { name: 'DROP OFF' })).getByText('≈ NYX GATEWAY (GAME TEXT PLACEHOLDER)')).toBeInTheDocument()
  })

  it('a placeholder read as where the owner is shows that place and no note', () => {
    const c = contract({
      id: 'C2',
      title: 'CX-3000',
      objectives: [objective({ id: 'C2:0', commodity: 'Agricium', scuTotal: 300, pickups: [leg(0, null, { location: 'everus', rawLocation: 'location' }), leg(1), leg(2)] })]
    })
    open(c)
    expect(within(row(1)).getByText('Everus Harbor')).toBeInTheDocument()
    expect(within(row(1)).queryByText(/GAME TEXT PLACEHOLDER/)).toBeNull()
  })

  it("shows the contract's notes in amber, e.g. that it may duplicate a scanned contract", () => {
    open(contract({ id: 'C2', title: 'CX-3000', notes: ['MAY DUPLICATE A SCANNED CONTRACT — CHECK AND ABANDON ONE'] }))
    expect(screen.getByText('MAY DUPLICATE A SCANNED CONTRACT — CHECK AND ABANDON ONE')).toHaveClass('amber')
  })

  it('a single unknown pickup is DEDUCED from what the others hold', () => {
    open(multi([leg(0, 100), leg(1, 50), leg(2)]))
    expect(within(row(3)).getByText('DEDUCED')).toHaveClass('amber')
    expect(row(3)).toHaveTextContent('150')
    expect(within(row(1)).queryByText('EST')).toBeNull()
  })

  it('setting 150 on one row shows the others as EST 75', () => {
    open()
    setScu(1, '150')
    expect(within(row(1)).queryByText('EST')).toBeNull()
    for (const n of [2, 3]) {
      expect(within(row(n)).getByText('EST')).toHaveClass('amber')
      expect(row(n)).toHaveTextContent('75')
    }
  })

  it('APPLY sends exactly one user batch with the leg.setScu', async () => {
    const { api, onClose } = open()
    setScu(1, '150')
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.sendBatch).toHaveBeenCalledTimes(1)
    expect(api.sendBatch).toHaveBeenCalledWith([{ type: 'leg.setScu', origin: 'user', objectiveId: 'C2:0', legId: 'C2:0~p0', scu: 150 }])
    expect(api.send).not.toHaveBeenCalled()
  })

  it('previews the change before APPLY', async () => {
    const { api } = open(multi(), {}, { preview: vi.fn().mockResolvedValue({ plan: planView(), diff: diff({ stopCountDelta: 1 }) }) })
    setScu(1, '150')
    await waitFor(() => expect(api.preview).toHaveBeenCalledWith([expect.objectContaining({ type: 'leg.setScu', scu: 150 })]))
    expect(await screen.findByRole('region', { name: 'IMPACT PREVIEW' })).toHaveTextContent('STOPS+1')
  })

  it('250 with 150 known is more than the total: message shown and APPLY disabled', () => {
    open()
    setScu(1, '150')
    setScu(2, '250')
    expect(screen.getByText('MORE THAN THE CONTRACT TOTAL (300 SCU)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'APPLY & RECALCULATE' })).toBeDisabled()
    setScu(2, '150')
    expect(screen.queryByText('MORE THAN THE CONTRACT TOTAL (300 SCU)')).toBeNull()
    expect(screen.getByRole('button', { name: 'APPLY & RECALCULATE' })).toBeEnabled()
  })

  it('shows a rejected batch inline in red and stays open', async () => {
    const { onClose } = open(multi(), {}, { sendBatch: vi.fn().mockResolvedValue({ ok: false, error: 'MORE THAN THE CONTRACT TOTAL (300 SCU)' }) })
    setScu(1, '150')
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('MORE THAN THE CONTRACT TOTAL (300 SCU)')
    expect(alert).toHaveClass('red')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('DISCARD CHANGES is disabled with no edits; with edits it restores the original and keeps the panel open', () => {
    const { api, onClose } = open()
    const discard = screen.getByRole('button', { name: 'DISCARD CHANGES' })
    expect(discard).toBeDisabled()
    setScu(1, '150')
    expect(discard).toBeEnabled()
    fireEvent.click(discard)
    expect(screen.getByLabelText('Pickup 1 SCU')).toHaveValue('')
    expect(screen.getByRole('button', { name: 'DISCARD CHANGES' })).toBeDisabled()
    expect(onClose).not.toHaveBeenCalled()
    expect(api.sendBatch).not.toHaveBeenCalled()
    expect(api.send).not.toHaveBeenCalled()
  })

  it('the header close button closes the panel', () => {
    const { onClose } = open()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('clearing an amount makes the pickup an estimate again', () => {
    open(multi([leg(0, 150), leg(1), leg(2)]))
    setScu(1, '')
    expect(within(row(1)).getByText('EST')).toBeInTheDocument()
    expect(row(1)).toHaveTextContent('100')
  })

  it('shows collected, and a collected pickup cannot be removed', () => {
    open(multi([leg(0, 100), leg(1), leg(2)]), { collected: { 'C2:0~p0': 40 } })
    expect(row(1)).toHaveTextContent('40')
    expect(within(row(1)).getByRole('button', { name: 'Remove pickup 1' })).toBeDisabled()
    expect(within(row(2)).getByRole('button', { name: 'Remove pickup 2' })).toBeEnabled()
  })

  it('NONE HERE settles a pickup at what was collected there', async () => {
    const { api } = open(multi([leg(0), leg(1), leg(2)]), { collected: { 'C2:0~p0': 40 } })
    fireEvent.click(within(row(1)).getByRole('button', { name: 'NONE HERE' }))
    expect(within(row(1)).queryByText('EST')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalled())
    expect(api.sendBatch).toHaveBeenCalledWith([{ type: 'leg.setScu', origin: 'user', objectiveId: 'C2:0', legId: 'C2:0~p0', scu: 40 }])
  })

  it('NONE HERE on a pickup with nothing collected settles it at 0 SCU', async () => {
    const { api } = open()
    const none = within(row(2)).getByRole('button', { name: 'NONE HERE' })
    expect(none).toHaveAttribute('title', 'Nothing more here: the amount becomes what was collected')
    fireEvent.click(none)
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalled())
    expect(api.sendBatch).toHaveBeenCalledWith([{ type: 'leg.setScu', origin: 'user', objectiveId: 'C2:0', legId: 'C2:0~p1', scu: 0 }])
  })

  it('removes a pickup and adds one at a chosen location in the same batch', async () => {
    const { api } = open()
    fireEvent.click(within(row(3)).getByRole('button', { name: 'Remove pickup 3' }))
    expect(screen.queryByRole('row', { name: 'Pickup 3' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '+ PICKUP' }))
    fireEvent.click(within(row(3)).getByRole('button', { name: 'Pickup 3 location' }))
    fireEvent.click(screen.getByRole('button', { name: 'Pickup 3: Everus Harbor Annex' }))
    setScu(3, '60')
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalledTimes(1))
    expect(api.sendBatch).toHaveBeenCalledWith([
      { type: 'leg.add', origin: 'user', objectiveId: 'C2:0', location: 'everus-annex' },
      { type: 'leg.remove', origin: 'user', objectiveId: 'C2:0', legId: 'C2:0~p2' },
      { type: 'leg.setScu', origin: 'user', objectiveId: 'C2:0', legId: 'C2:0~u0', scu: 60 }
    ])
  })

  it('applies only what the owner changed, whatever changed live while the panel was open', async () => {
    const { api, view } = open()
    // meanwhile the log confirms pickup 2 (80 SCU) and adds a fourth pickup
    const live = multi([leg(0), leg(1, 80), leg(2), leg(3, null, { location: 'everus-annex' })])
    const later = { ...api, state: { ...api.state!, contracts: { C2: live }, collected: { 'C2:0~p1': 80 } } }
    vi.mocked(useBca).mockReturnValue(later)
    view.rerender(<ContractDetail contractId="C2" onClose={() => {}} />)
    setScu(1, '50')
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalledTimes(1))
    expect(api.sendBatch).toHaveBeenCalledWith([{ type: 'leg.setScu', origin: 'user', objectiveId: 'C2:0', legId: 'C2:0~p0', scu: 50 }])
  })

  it('a pickup the owner removed that is already gone live is not removed again', async () => {
    const { api, view } = open()
    fireEvent.click(within(row(3)).getByRole('button', { name: 'Remove pickup 3' }))
    setScu(1, '10')
    vi.mocked(useBca).mockReturnValue({ ...api, state: { ...api.state!, contracts: { C2: multi([leg(0), leg(1)]) } } })
    view.rerender(<ContractDetail contractId="C2" onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalledTimes(1))
    expect(api.sendBatch).toHaveBeenCalledWith([{ type: 'leg.setScu', origin: 'user', objectiveId: 'C2:0', legId: 'C2:0~p0', scu: 10 }])
  })

  it('adding a pickup and removing it again leaves nothing to apply', () => {
    const { api } = open(contract())
    fireEvent.click(screen.getByRole('button', { name: '+ PICKUP' }))
    fireEvent.click(within(row(2)).getByRole('button', { name: 'Remove pickup 2' }))
    expect(within(row(1)).queryByText('EST')).toBeNull()
    expect(screen.getByRole('button', { name: 'APPLY & RECALCULATE' })).toBeDisabled()
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  it('typing the leg total back in after adding a pickup is still an edit', async () => {
    const { api } = open(contract())
    fireEvent.click(screen.getByRole('button', { name: '+ PICKUP' }))
    setScu(1, '64')
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalled())
    expect(api.sendBatch).toHaveBeenCalledWith([
      { type: 'leg.add', origin: 'user', objectiveId: 'C1:0', location: null },
      { type: 'leg.setScu', origin: 'user', objectiveId: 'C1:0', legId: 'C1:0~p0', scu: 64 }
    ])
  })

  it('a pickup added to a single-pickup contract turns the original into an estimate', () => {
    open(contract())
    expect(within(row(1)).queryByText('EST')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '+ PICKUP' }))
    expect(within(row(1)).getByText('EST')).toBeInTheDocument()
    expect(within(row(2)).getByText('EST')).toBeInTheDocument()
  })

  it('changing a location sends leg.setLocation', async () => {
    const { api } = open()
    fireEvent.click(screen.getByRole('button', { name: 'Pickup 2 location' }))
    fireEvent.click(screen.getByRole('button', { name: 'Pickup 2: Seraphim Station' }))
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalled())
    expect(api.sendBatch).toHaveBeenCalledWith([{ type: 'leg.setLocation', origin: 'user', objectiveId: 'C2:0', legId: 'C2:0~p1', location: 'seraphim' }])
  })

  it('lists the drop-offs with their delivered amounts and the totals', () => {
    const c = multi([leg(0, 100), leg(1), leg(2)])
    c.objectives.push(objective({ id: 'C2:1', commodity: 'Agricium', scuTotal: 40, destination: 'everus', pickup: 'tressler' }))
    open(c, { delivered: { 'C2:0': 20 } })
    const drops = screen.getByRole('table', { name: 'DROP OFF' })
    expect(within(drops).getByText('Seraphim Station')).toBeInTheDocument()
    expect(within(drops).getByText('Everus Harbor')).toBeInTheDocument()
    expect(within(drops).getAllByRole('row')).toHaveLength(3)
    expect(within(drops).getByRole('row', { name: 'Drop-off 1' })).toHaveTextContent('20')
    expect(within(drops).getByLabelText('Drop-off 1 SCU')).toHaveValue('300')
    expect(within(drops).getByLabelText('Drop-off 2 SCU')).toHaveValue('40')
  })

  it('says so when the contract is gone', () => {
    mockBca()
    render(<ContractDetail contractId="nope" onClose={() => {}} />)
    expect(screen.getByText('This contract no longer exists.')).toBeInTheDocument()
  })
})

describe('manifest rows', () => {
  const scene = (c = multi([leg(0, 100), leg(1), leg(2)])) => {
    const api = mockBca({ plan: planView({ stops: [], nextStop: null, stopCount: 0 }) }, { contracts: { [c.id]: c } })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    return api
  }

  it('a multi-pickup row shows N PICKUPS and the unknown count chip, both opening the panel', () => {
    const api = scene()
    fireEvent.click(screen.getByRole('button', { name: /3 PICKUPS/ }))
    expect(api.openContractDetail).toHaveBeenCalledWith('C2')
    const chip = screen.getByText('2 ?')
    expect(chip).toHaveClass('amber')
    fireEvent.click(chip)
    expect(api.openContractDetail).toHaveBeenCalledTimes(2)
  })

  it('no unknown chip when every pickup amount is known', () => {
    scene(multi([leg(0, 100), leg(1, 100), leg(2, 100)]))
    expect(screen.getByRole('button', { name: /3 PICKUPS/ })).toBeInTheDocument()
    expect(screen.queryByText(/\d \?$/)).toBeNull()
  })

  it('a pickup without a location makes the row NO MATCH', () => {
    scene(multi([leg(0, 100), leg(1, null, { location: null }), leg(2)]))
    expect(screen.getByText('NO MATCH')).toBeInTheDocument()
  })

  it('a single-pickup contract with two objectives shows 2 DROP-OFFS', () => {
    const c = contract()
    c.objectives.push(objective({ id: 'C1:1', commodity: 'Agricium', scuTotal: 16, pickup: 'tressler', destination: 'everus', rawDestination: 'Everus Harbor' }))
    const api = scene(c)
    const chips = screen.getAllByRole('button', { name: /2 DROP-OFFS/ })
    expect(chips).toHaveLength(2)
    fireEvent.click(chips[0]!)
    expect(api.openContractDetail).toHaveBeenCalledWith('C1')
    // (the PICKUPS segment of the view selector is not a chip)
    expect(screen.queryByText(/\d PICKUPS/)).toBeNull()
  })

  it('a plain contract shows neither chip', () => {
    scene(contract())
    expect(screen.queryByText(/\d (DROP-OFFS|PICKUPS)/)).toBeNull()
  })
})

describe('Quick Fix on a multi-pickup contract', () => {
  it('offers no pickup field and links to the panel', () => {
    const c = multi([leg(0, 100), leg(1), leg(2)])
    const api = mockBca({}, { contracts: { C2: c } })
    const onClose = vi.fn()
    render(<QuickFix contractId="C2" onClose={onClose} />)
    expect(screen.queryByRole('button', { name: /^Pickup: / })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '3 PICKUPS — EDIT IN CONTRACT' }))
    expect(api.openContractDetail).toHaveBeenCalledWith('C2')
    expect(onClose).toHaveBeenCalled()
  })

  it('still applies its other edits without a pickup command', async () => {
    const api = mockBca({}, { contracts: { C2: multi() } })
    render(<QuickFix contractId="C2" onClose={() => {}} />)
    typeTotal(48)
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalled())
    const cmds = vi.mocked(api.sendBatch).mock.calls[0]![0]
    expect(cmds.some((x) => x.type === 'field.edit' && x.field === 'pickup')).toBe(false)
    expect(cmds).toEqual([expect.objectContaining({ field: 'scuTotal', value: 48 })])
  })

  it('a single-pickup contract keeps its pickup field', () => {
    mockBca()
    render(<QuickFix contractId="C1" onClose={() => {}} />)
    expect(screen.getByRole('button', { name: 'Pickup: Port Tressler' })).toBeInTheDocument()
    expect(screen.queryByText(/EDIT IN CONTRACT/)).toBeNull()
  })
})

describe('opening the panel from route and hold', () => {
  it('a route stop card lists its contracts; tapping one opens the panel', () => {
    const openContract = vi.fn()
    render(
      <StopList
        stops={planView().stops}
        locationById={new Map(LOCATIONS.map((l) => [l.id, l]))}
        nextIndex={0}
        onReorder={() => {}}
        onToggleElevator={() => {}}
        contractTitle={(id) => (id === 'C1' ? 'CX-2291' : id)}
        onOpenContract={openContract}
      />
    )
    const buttons = screen.getAllByRole('button', { name: 'Open contract CX-2291' })
    expect(buttons).toHaveLength(2)
    fireEvent.click(buttons[0]!)
    expect(openContract).toHaveBeenCalledWith('C1')
  })

  it('a hold checklist box row opens its contract', () => {
    const openContract = vi.fn()
    const row = { id: 'C1:0#0', objectiveId: 'C1:0', contractId: 'C1', size: 16, commodity: 'Agricium', contract: 'CX-2291', destination: 'Seraphim Station', destId: 'seraphim', badge: 'A1' }
    render(
      <StopChecklist
        title="LOAD HERE"
        groups={[{ key: 'seraphim', letter: 'A', destId: 'seraphim', destination: 'Seraphim Station', contract: null, rows: [row], scu: 16, summary: '1× 16 SCU = 16 SCU · 1 BOX' }]}
        codes={new Map()}
        checked={new Set()}
        disabled={false}
        selected={null}
        onToggle={() => {}}
        onToggleGroup={() => {}}
        onSelect={() => {}}
        onOpenContract={openContract}
      />
    )
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    fireEvent.click(screen.getByRole('button', { name: 'Open contract CX-2291' }))
    expect(openContract).toHaveBeenCalledWith('C1')
  })
})

describe('BcaProvider panel state', () => {
  it('openContractDetail and closeContractDetail drive contractDetailId', async () => {
    const { BcaProvider, useBca: realUse } = await vi.importActual<typeof import('../../src/client/BcaProvider')>('../../src/client/BcaProvider')
    const snap = { connected: false, state: null, plan: null, settings: null, ships: [], locations: [], bodies: [], status: null, local: false, read: null }
    const conn = { connect: vi.fn(), dispose: vi.fn(), subscribe: () => () => {}, getSnapshot: () => snap }
    let api: ReturnType<typeof realUse> | null = null
    const Probe = (): null => {
      api = realUse()
      return null
    }
    render(
      <BcaProvider connection={conn as never}>
        <Probe />
      </BcaProvider>
    )
    expect(api!.contractDetailId).toBeNull()
    act(() => api!.openContractDetail('C9'))
    expect(api!.contractDetailId).toBe('C9')
    act(() => api!.closeContractDetail())
    expect(api!.contractDetailId).toBeNull()
  })
})

describe('ABANDON CONTRACT', () => {
  it('is the only end action (no REMOVE CONTRACT), sits apart from APPLY, and asks inline first', () => {
    const { api } = open()
    expect(screen.queryByRole('button', { name: 'REMOVE CONTRACT' })).toBeNull()
    const remove = screen.getByRole('button', { name: 'ABANDON CONTRACT' })
    expect(remove).not.toHaveClass('primary')
    expect(remove.closest('.drawer-abandon')).not.toBeNull()
    expect(screen.getByRole('button', { name: /APPLY/ }).closest('.drawer-abandon')).toBeNull()
    fireEvent.click(remove)
    const ask = screen.getByRole('group', { name: 'Abandon contract' })
    expect(ask).toHaveTextContent('ABANDON "CX-3000"? IT LEAVES THE ROUTE AND THE HOLD PLAN AND STAYS IN FINISHED.')
    expect(ask).not.toHaveTextContent('ABOARD')
    expect(api.send).not.toHaveBeenCalled()
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  it('with cargo aboard, adds the amber line with its SCU', () => {
    open(multi(), { aboard: { 'C2:0': 48 } })
    fireEvent.click(screen.getByRole('button', { name: 'ABANDON CONTRACT' }))
    const line = within(screen.getByRole('group', { name: 'Abandon contract' })).getByText('48 SCU OF IT IS ABOARD — UNLOAD IT IN GAME.')
    expect(line).toHaveClass('amber')
  })

  it('CANCEL keeps the contract and sends nothing', () => {
    const { api, onClose } = open()
    fireEvent.click(screen.getByRole('button', { name: 'ABANDON CONTRACT' }))
    fireEvent.click(within(screen.getByRole('group', { name: 'Abandon contract' })).getByRole('button', { name: 'CANCEL' }))
    expect(screen.queryByRole('group', { name: 'Abandon contract' })).toBeNull()
    expect(api.send).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('confirming sends contract.ended abandoned (UNDO brings it back) and closes the panel', async () => {
    const { api, onClose } = open()
    fireEvent.click(screen.getByRole('button', { name: 'ABANDON CONTRACT' }))
    fireEvent.click(within(screen.getByRole('group', { name: 'Abandon contract' })).getByRole('button', { name: 'ABANDON' }))
    expect(api.send).toHaveBeenCalledWith({ type: 'contract.ended', origin: 'user', id: 'C2', status: 'abandoned' })
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('a refused abandon stays open and says why', async () => {
    const { onClose } = open(multi(), {}, { send: vi.fn().mockResolvedValue({ ok: false, error: 'unknown contract C2' }) })
    fireEvent.click(screen.getByRole('button', { name: 'ABANDON CONTRACT' }))
    fireEvent.click(within(screen.getByRole('group', { name: 'Abandon contract' })).getByRole('button', { name: 'ABANDON' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('unknown contract C2')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('a finished contract shows no ABANDON CONTRACT button', () => {
    open(contract({ id: 'C2', title: 'CX-3000', status: 'abandoned' }))
    expect(screen.queryByRole('button', { name: 'ABANDON CONTRACT' })).toBeNull()
  })
})

describe('COMPLETE CONTRACT', () => {
  const ask = (): HTMLElement => screen.getByRole('group', { name: 'Complete contract' })

  it('sits on the row of ABANDON CONTRACT, cyan, and asks inline first with focus on CANCEL', () => {
    const { api } = open(multi(), { aboard: { 'C2:0': 160 }, delivered: { 'C2:0': 40 } })
    const complete = screen.getByRole('button', { name: 'COMPLETE CONTRACT' })
    expect(complete).toHaveClass('primary', 'touch-target')
    expect(complete.closest('.drawer-end-row')).toBe(screen.getByRole('button', { name: 'ABANDON CONTRACT' }).closest('.drawer-end-row'))
    fireEvent.click(complete)
    expect(ask()).toHaveTextContent('COMPLETE THIS CONTRACT?')
    expect(within(ask()).getByText('160 SCU STILL ABOARD → DELIVERED')).toBeInTheDocument()
    expect(within(ask()).getByText('100 SCU NOT PICKED UP')).toHaveClass('amber')
    expect(within(ask()).getByText('+480,000 aUEC TO THIS RUN')).toBeInTheDocument()
    expect(within(ask()).getByRole('button', { name: 'CANCEL' })).toHaveFocus()
    expect(within(ask()).getByRole('button', { name: 'COMPLETE' })).toHaveClass('primary')
    expect(api.send).not.toHaveBeenCalled()
  })

  it('leaves out the aboard and not-picked-up lines when they are zero, and says REWARD UNKNOWN', () => {
    open(contract({ id: 'C2', title: 'CX-3000', reward: null, objectives: [objective({ id: 'C2:0', scuTotal: 10, destination: 'seraphim' })] }), { delivered: { 'C2:0': 10 } })
    fireEvent.click(screen.getByRole('button', { name: 'COMPLETE CONTRACT' }))
    expect(ask()).not.toHaveTextContent('ABOARD')
    expect(ask()).not.toHaveTextContent('NOT PICKED UP')
    expect(within(ask()).getByText('REWARD UNKNOWN')).toBeInTheDocument()
  })

  it('CANCEL sends nothing and brings the row back', () => {
    const { api } = open()
    fireEvent.click(screen.getByRole('button', { name: 'COMPLETE CONTRACT' }))
    fireEvent.click(within(ask()).getByRole('button', { name: 'CANCEL' }))
    expect(screen.queryByRole('group', { name: 'Complete contract' })).toBeNull()
    expect(screen.getByRole('button', { name: 'COMPLETE CONTRACT' })).toBeInTheDocument()
    expect(api.send).not.toHaveBeenCalled()
  })

  it('COMPLETE sends contract.ended completed (CC-R1) and closes the panel', async () => {
    const { api, onClose } = open(multi(), { aboard: { 'C2:0': 160 } })
    fireEvent.click(screen.getByRole('button', { name: 'COMPLETE CONTRACT' }))
    fireEvent.click(within(ask()).getByRole('button', { name: 'COMPLETE' }))
    expect(api.send).toHaveBeenCalledWith({ type: 'contract.ended', origin: 'user', id: 'C2', status: 'completed' })
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('a refused completion stays open and says why', async () => {
    const { onClose } = open(multi(), {}, { send: vi.fn().mockResolvedValue({ ok: false, error: 'unknown contract C2' }) })
    fireEvent.click(screen.getByRole('button', { name: 'COMPLETE CONTRACT' }))
    fireEvent.click(within(ask()).getByRole('button', { name: 'COMPLETE' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('unknown contract C2')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('the inline answers are equal widths, 12 px apart, and the focus ring has room inside the scrolling body', () => {
    expect(decls('.drawer-abandon-actions')).toMatchObject({ display: 'grid', 'grid-template-columns': 'repeat(2, minmax(0, 200px))', gap: '12px' })
    expect(decls('.drawer-end-row').gap).toBe('12px')
    // 2 px ring + 2 px offset
    expect(decls('.drawer-abandon').padding).toBe('12px 4px 4px')
  })

  it('a finished contract shows no COMPLETE CONTRACT button', () => {
    open(contract({ id: 'C2', title: 'CX-3000', status: 'completed' }))
    expect(screen.queryByRole('button', { name: 'COMPLETE CONTRACT' })).toBeNull()
  })
})

describe('drawer groups (variant B)', () => {
  const group = (name: string): HTMLElement => screen.getByRole('region', { name })
  const local = (h: number, m: number): string => new Date(2026, 11, 6, h, m).toISOString()

  it('shows the groups in order: CONTRACT, READ, ↑ PICK UP, ↓ DROP OFF', () => {
    open()
    const heads = [...document.querySelectorAll('.drawer-group .group-head h3')].map((h) => h.textContent)
    expect(heads).toEqual(['CONTRACT', 'READ', '↑ PICK UP', '↓ DROP OFF'])
  })

  it('the CONTRACT heading shows the status and the accepted time', () => {
    open({ ...multi(), acceptedAt: local(14, 2) })
    expect(within(group('CONTRACT')).getByText('ACTIVE · ACCEPTED 14:02')).toBeInTheDocument()
  })

  it('editing reward and max box sends both field.edit in one batch on APPLY', async () => {
    const { api, onClose } = open()
    fireEvent.change(screen.getByRole('textbox', { name: 'REWARD' }), { target: { value: '500,000' } })
    expect(screen.getByRole('textbox', { name: 'REWARD' })).toHaveValue('500,000')
    fireEvent.click(screen.getByRole('button', { name: 'Max box size 8' }))
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.sendBatch).toHaveBeenCalledTimes(1)
    expect(api.sendBatch).toHaveBeenCalledWith([
      { type: 'field.edit', origin: 'user', contractId: 'C2', objectiveId: null, field: 'reward', value: 500000 },
      { type: 'field.edit', origin: 'user', contractId: 'C2', objectiveId: null, field: 'maxBoxSize', value: 8 }
    ])
  })

  it('editing the title enables APPLY; DISCARD CHANGES restores it', () => {
    open()
    fireEvent.change(screen.getByRole('textbox', { name: 'TITLE' }), { target: { value: 'CX-3001' } })
    expect(screen.getByRole('button', { name: 'APPLY & RECALCULATE' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'DISCARD CHANGES' }))
    expect(screen.getByRole('textbox', { name: 'TITLE' })).toHaveValue('CX-3000')
  })

  it('max box 8 is pressed; none set shows no pressed button', () => {
    const { view } = open({ ...multi(), maxBoxSize: 8 })
    for (const n of [1, 2, 4, 8, 16, 24, 32]) {
      const b = screen.getByRole('button', { name: `Max box size ${n}` })
      expect(b).toHaveAttribute('aria-pressed', String(n === 8))
      expect(b.classList.contains('primary')).toBe(n === 8)
    }
    view.unmount()
    open({ ...multi(), maxBoxSize: null })
    expect(screen.queryByRole('button', { pressed: true })).toBeNull()
    expect(within(group('CONTRACT')).getByText('—')).toHaveClass('value-missing')
  })

  it('REWARD shows EDITED after a user edit and READ for a read value', () => {
    const { view } = open({ ...multi(), provenance: { reward: { origin: 'user', at: 't1' }, maxBoxSize: { origin: 'reader', at: 't0' } } })
    const reward = (): HTMLElement => screen.getByRole('textbox', { name: 'REWARD' }).closest('.group-field') as HTMLElement
    const maxBox = (): HTMLElement => screen.getByRole('button', { name: 'Max box size 16' }).closest('.group-field') as HTMLElement
    expect(within(reward()).getByText('EDITED')).toHaveClass('src-tag', 'amber')
    expect(within(maxBox()).getByText('READ')).toHaveClass('src-tag')
    expect(within(maxBox()).getByText('READ')).not.toHaveClass('amber')
    view.unmount()
    open({ ...multi(), provenance: { reward: { origin: 'reader', at: 't0' } } })
    expect(within(reward()).getByText('READ')).toHaveClass('src-tag')
    // typing a new value makes it the owner's
    fireEvent.change(screen.getByRole('textbox', { name: 'REWARD' }), { target: { value: '1' } })
    expect(within(reward()).getByText('EDITED')).toHaveClass('amber')
  })

  it("READ group shows the newest read's engine and seconds", () => {
    const reads = [
      { id: 'r1', appliedAt: 't1', engine: 'paddle' as const, readAt: local(13, 0), ms: 900 },
      { id: 'r2', appliedAt: 't2', engine: 'claude' as const, readAt: local(14, 2), ms: 4800 }
    ]
    open({ ...multi(), origin: 'reader', reads })
    const read = group('READ')
    expect(within(read).getByText('CLAUDE · 14:02 · 4.8 S')).toBeInTheDocument()
    expect(read.querySelector('img')).toHaveAttribute('src', '/captures/r2.png')
    expect(within(read).getByText('THE CAPTURE THIS CONTRACT WAS READ FROM')).toBeInTheDocument()
    expect(within(read).getByRole('button', { name: 'VIEW' })).toBeInTheDocument()
  })

  it('a read link without metadata shows no heading aside', () => {
    open({ ...multi(), reads: [{ id: 'r1', appliedAt: 't1' }] })
    expect(group('READ').querySelector('.group-head .label')).toBeNull()
  })

  it('REPORT READ sends read.report and shows REPORTED', async () => {
    const { api, view } = open({ ...multi(), reads: [{ id: 'r2', appliedAt: 't2' }] })
    const report = within(group('READ')).getByRole('button', { name: 'REPORT READ' })
    expect(report).toHaveClass('amber')
    fireEvent.click(report)
    await waitFor(() => expect(api.reportRead).toHaveBeenCalledWith('r2', 'C2'))
    vi.mocked(useBca).mockReturnValue({ ...api, status: { reportedReads: ['r2'] } as never })
    view.rerender(<ContractDetail contractId="C2" onClose={() => {}} />)
    expect(within(group('READ')).getByRole('button', { name: 'REPORTED' })).toBeDisabled()
    expect(within(group('READ')).queryByRole('button', { name: 'REPORT READ' })).toBeNull()
  })

  it('a refused report says why in the drawer', async () => {
    open({ ...multi(), reads: [{ id: 'r2', appliedAt: 't2' }] }, {}, { reportRead: vi.fn().mockResolvedValue({ ok: false, error: 'CAPTURE NOT KEPT' }) })
    fireEvent.click(screen.getByRole('button', { name: 'REPORT READ' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('CAPTURE NOT KEPT')
  })

  it('a capture that was not kept says CAPTURE NOT KEPT, with no image and no REPORT READ', () => {
    open({ ...multi(), reads: [{ id: 'r2', appliedAt: 't2' }] })
    fireEvent.error(group('READ').querySelector('img')!)
    expect(within(group('READ')).getByText('CAPTURE NOT KEPT')).toBeInTheDocument()
    expect(group('READ').querySelector('img')).toBeNull()
    expect(within(group('READ')).queryByRole('button', { name: 'REPORT READ' })).toBeNull()
    expect(within(group('READ')).queryByRole('button', { name: 'VIEW' })).toBeNull()
  })

  it('a log contract with no read says FROM THE GAME LOG', () => {
    const { view } = open({ ...multi(), origin: 'log' })
    expect(within(group('READ')).getByText('FROM THE GAME LOG')).toBeInTheDocument()
    expect(group('READ').querySelector('img')).toBeNull()
    view.unmount()
    open({ ...multi(), origin: 'user' })
    expect(within(group('READ')).getByText('NO READ')).toBeInTheDocument()
  })

  /** Agricium to Seraphim and Tungsten to Everus, both picked up at Port Tressler */
  const twoDeliveries = () =>
    contract({
      id: 'C2',
      title: 'CX-3000',
      objectives: [
        objective({ id: 'C2:0', commodity: 'Agricium', scuTotal: 24, pickup: 'tressler', destination: 'seraphim' }),
        objective({ id: 'C2:1', commodity: 'Tungsten', scuTotal: 20, pickup: 'tressler', destination: 'everus' })
      ]
    })

  it('two deliveries: each pickup says FOR <destination>; + PICKUP asks which one', async () => {
    const { api } = open(twoDeliveries())
    expect(within(screen.getByRole('row', { name: 'Pickup 1 · 1' })).getByText('FOR Seraphim Station')).toBeInTheDocument()
    expect(within(screen.getByRole('row', { name: 'Pickup 1 · 2' })).getByText('FOR Everus Harbor')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '+ PICKUP' }))
    const ask = screen.getByRole('group', { name: 'Add a pickup for' })
    expect(within(ask).getAllByRole('button').map((b) => b.textContent)).toEqual(['FOR Seraphim Station', 'FOR Everus Harbor'])
    fireEvent.click(within(ask).getByRole('button', { name: 'FOR Everus Harbor' }))
    expect(screen.queryByRole('group', { name: 'Add a pickup for' })).toBeNull()
    expect(screen.getByRole('row', { name: 'Pickup 2 · 2' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalled())
    expect(api.sendBatch).toHaveBeenCalledWith([{ type: 'leg.add', origin: 'user', objectiveId: 'C2:1', location: null }])
  })

  it('one delivery: no FOR line and + PICKUP adds at once', () => {
    open()
    expect(screen.queryByText(/^FOR /)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '+ PICKUP' }))
    expect(screen.getByRole('row', { name: 'Pickup 4' })).toBeInTheDocument()
  })

  it('each pickup and drop-off row carries its cargo mark', () => {
    open(twoDeliveries())
    expect(within(screen.getByRole('row', { name: 'Pickup 1 · 2' })).getByText('TU')).toHaveClass('cargo-mark')
    expect(within(screen.getByRole('row', { name: 'Drop-off 1' })).getByText('AG')).toHaveClass('cargo-mark')
  })

  it('editing a destination and a commodity in DROP OFF sends field.edit with the objectiveId', async () => {
    const { api } = open(twoDeliveries())
    fireEvent.change(screen.getByRole('textbox', { name: 'Drop-off 2 commodity' }), { target: { value: 'Gold' } })
    fireEvent.click(screen.getByRole('button', { name: 'Drop-off 2 destination' }))
    fireEvent.click(screen.getByRole('button', { name: 'Drop-off 2: Port Tressler' }))
    // the pickups follow the drafted destination
    expect(within(screen.getByRole('row', { name: 'Pickup 1 · 2' })).getByText('FOR Port Tressler')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalled())
    expect(api.sendBatch).toHaveBeenCalledWith([
      { type: 'field.edit', origin: 'user', contractId: 'C2', objectiveId: 'C2:1', field: 'commodity', value: 'Gold' },
      { type: 'field.edit', origin: 'user', contractId: 'C2', objectiveId: 'C2:1', field: 'destination', value: 'tressler' }
    ])
  })

  it('a drop-off SCU total checks the pickups against the drafted total', async () => {
    const { api } = open(multi([leg(0, 100), leg(1, 100), leg(2, 100)]))
    fireEvent.change(screen.getByRole('textbox', { name: 'Drop-off 1 SCU' }), { target: { value: '250' } })
    expect(screen.getByText('MORE THAN THE CONTRACT TOTAL (250 SCU)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'APPLY & RECALCULATE' })).toBeDisabled()
    fireEvent.change(screen.getByRole('textbox', { name: 'Drop-off 1 SCU' }), { target: { value: '400' } })
    fireEvent.click(screen.getByRole('button', { name: 'APPLY & RECALCULATE' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalled())
    expect(api.sendBatch).toHaveBeenCalledWith([{ type: 'field.edit', origin: 'user', contractId: 'C2', objectiveId: 'C2:0', field: 'scuTotal', value: 400 }])
  })

  /** APPLY is disabled, the message is shown next to the marked field, and nothing is sent */
  const blocked = (api: ReturnType<typeof bcaApi>, field: HTMLElement, message: string): void => {
    const apply = screen.getByRole('button', { name: 'APPLY & RECALCULATE' })
    expect(apply).toBeDisabled()
    expect(screen.getByText(message)).toHaveClass('red')
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveClass('amber')
    fireEvent.click(apply)
    expect(api.sendBatch).not.toHaveBeenCalled()
  }

  it('an empty TITLE blocks APPLY with TITLE CANNOT BE EMPTY, even with other edits', () => {
    const { api } = open()
    fireEvent.click(screen.getByRole('button', { name: 'Max box size 8' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'TITLE' }), { target: { value: '  ' } })
    blocked(api, screen.getByRole('textbox', { name: 'TITLE' }), 'TITLE CANNOT BE EMPTY')
  })

  it('an empty DROP OFF commodity blocks APPLY with COMMODITY CANNOT BE EMPTY', () => {
    const { api } = open(twoDeliveries())
    fireEvent.change(screen.getByRole('textbox', { name: 'Drop-off 2 commodity' }), { target: { value: '' } })
    blocked(api, screen.getByRole('textbox', { name: 'Drop-off 2 commodity' }), 'COMMODITY CANNOT BE EMPTY')
  })

  it.each(['0', ''])('a DROP OFF SCU total of %j blocks APPLY with SCU TOTAL MUST BE MORE THAN 0', (value) => {
    const { api } = open(twoDeliveries())
    const total = screen.getByRole('textbox', { name: 'Drop-off 1 SCU' })
    fireEvent.change(total, { target: { value } })
    // an emptied box stays empty while the owner retypes it
    expect(total).toHaveValue(value)
    blocked(api, total, 'SCU TOTAL MUST BE MORE THAN 0')
  })

  it('with several deliveries an over-total alert names its delivery', () => {
    const c = multi([leg(0, 100), leg(1, 100), leg(2, 100)])
    c.objectives.push(objective({ id: 'C2:1', commodity: 'Agricium', scuTotal: 40, destination: 'everus', pickup: 'tressler' }))
    open(c)
    fireEvent.change(screen.getByRole('textbox', { name: 'Drop-off 1 SCU' }), { target: { value: '250' } })
    expect(screen.getByText('FOR Seraphim Station: MORE THAN THE CONTRACT TOTAL (250 SCU)')).toBeInTheDocument()
  })

  it('a cleared REWARD (never sent) shows no EDITED tag', () => {
    open({ ...multi(), provenance: { reward: { origin: 'reader', at: 't0' } } })
    fireEvent.change(screen.getByRole('textbox', { name: 'REWARD' }), { target: { value: '' } })
    const reward = screen.getByRole('textbox', { name: 'REWARD' }).closest('.group-field') as HTMLElement
    expect(within(reward).queryByText('EDITED')).toBeNull()
    expect(within(reward).getByText('READ')).toBeInTheDocument()
  })

  it('remove buttons are named per delivery when there are several', () => {
    open(twoDeliveries())
    expect(screen.getByRole('button', { name: 'Remove pickup 1 · 2' })).toBeInTheDocument()
  })

  it('a report that went through shows REPORTED at once', async () => {
    open({ ...multi(), reads: [{ id: 'r2', appliedAt: 't2' }] })
    fireEvent.click(screen.getByRole('button', { name: 'REPORT READ' }))
    expect(await screen.findByRole('button', { name: 'REPORTED' })).toBeDisabled()
  })

  it('layout at 360 px keeps the max-box buttons inside the drawer (no horizontal overflow)', () => {
    // jsdom does no layout: pin the rules that let a 360 px drawer wrap instead of scrolling sideways
    expect(decls('.drawer-group')['min-width']).toBe('0')
    expect(decls('.group-field')['grid-template-columns']).toBe('minmax(0, 110px) minmax(0, 1fr)')
    expect(decls('.group-unit')).toMatchObject({ 'flex-wrap': 'wrap', 'min-width': '0' })
    expect(decls('.box-sizes')).toMatchObject({ display: 'flex', 'flex-wrap': 'wrap' })
    open()
    expect(screen.getByRole('button', { name: 'Max box size 32' }).closest('.box-sizes')).not.toBeNull()
  })
})

describe('side drawers: focus', () => {
  it('ContractDetail takes the focus on open (on itself) and gives it back to its opener on close', () => {
    const c = multi()
    mockBca({}, { contracts: { [c.id]: c } })
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const view = render(<ContractDetail contractId={c.id} onClose={() => {}} />)
    const drawer = screen.getByRole('dialog', { name: 'Contract CX-3000' })
    expect(drawer).toHaveAttribute('tabindex', '-1')
    expect(drawer).toHaveFocus()
    view.unmount()
    expect(opener).toHaveFocus()
    opener.remove()
  })

  it('QuickFix takes the focus on open and gives it back on close', () => {
    const c = multi()
    mockBca({}, { contracts: { [c.id]: c } })
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const view = render(<QuickFix contractId={c.id} onClose={() => {}} />)
    expect(screen.getByRole('dialog', { name: 'Fix contract CX-3000' })).toHaveFocus()
    view.unmount()
    expect(opener).toHaveFocus()
    opener.remove()
  })
})
