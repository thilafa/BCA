import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { PlanStop } from '@core/plan/buildPlan'
import { commodityCodes } from '@core/model/commodityCodes'
import { CargoMark } from '../../src/client/components/CargoMark'
import { OffGridList, StopChecklist, type ChecklistRow, type OffGridToggles } from '../../src/client/components/hold/StopChecklist'
import { ManifestScreen } from '../../src/client/screens/ManifestScreen'
import { useBca } from '../../src/client/BcaProvider'
import { objective } from '../builders'
import { bcaApi, contract, line, planView } from './bcaFixtures'

// Cargo marks in the lists: the badge printed on a commodity's boxes sits before its name wherever the Manifest and
// the Hold list it, so a box, its commodity and its place can be matched at a glance.

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  localStorage.clear()
})

/** C1 (accepted first): Agricium, Port Tressler → Seraphim. C2: Processed Food and Pressurized Fuel, Everus → Seraphim. */
const c2 = contract({
  id: 'C2',
  title: 'CX-3000',
  acceptedAt: '2026-11-26T11:00:00.000Z',
  objectives: [
    objective({ id: 'C2:0', commodity: 'Processed Food', scuTotal: 32, pickup: 'everus', destination: 'seraphim', rawDestination: 'Seraphim Station' }),
    objective({ id: 'C2:1', commodity: 'Pressurized Fuel', scuTotal: 16, pickup: 'everus', destination: 'seraphim', rawDestination: 'Seraphim Station' })
  ]
})
const contracts = { C1: contract(), C2: c2 }
const food = line({ contractId: 'C2', objectiveId: 'C2:0', commodity: 'Processed Food', scu: 32, boxes: [32] })
const fuel = line({ contractId: 'C2', objectiveId: 'C2:1', commodity: 'Pressurized Fuel', scu: 16, boxes: [16] })
const stopAt = (locationId: string, over: Partial<PlanStop> = {}): PlanStop => ({ ...planView().stops[0]!, picks: [], drops: [], locationId, ...over })

function manifest(view: 'contracts' | 'pickups' | 'dropoffs'): void {
  localStorage.setItem('bca.manifestView', view)
  const stops = [stopAt('tressler', { picks: [line()] }), stopAt('everus', { picks: [food, fuel] }), stopAt('seraphim', { drops: [line(), food, fuel] })]
  vi.mocked(useBca).mockReturnValue(bcaApi({ plan: planView({ stops, nextStop: stops[0]!, stopCount: 3 }) }, { contracts }))
  render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
}

/** the badge standing before a commodity name: the name's element holds both */
const markBefore = (name: HTMLElement): HTMLElement => {
  const badge = name.querySelector('.cargo-mark') as HTMLElement
  expect(badge).not.toBeNull()
  // before the name's own text
  expect(name.firstElementChild).toBe(badge)
  return badge
}
const marks = (within_: HTMLElement, commodity: string): string[] => within(within_).getAllByText(commodity).map((el) => markBefore(el).textContent ?? '')

describe('CargoMark', () => {
  it('is a decorative badge: hidden from assistive tech, its title the commodity', () => {
    render(<CargoMark mark="PI" commodity="Pressurized Ice" />)
    const badge = screen.getByText('PI')
    expect(badge).toHaveClass('cargo-mark')
    expect(badge).toHaveAttribute('aria-hidden', 'true')
    expect(badge).toHaveAttribute('title', 'Pressurized Ice')
  })
})

describe('cargo marks in the Manifest', () => {
  it('DROP-OFFS: every row wears its commodity mark before the name', () => {
    manifest('dropoffs')
    const group = screen.getByRole('region', { name: /^Seraphim Station/ })
    expect(marks(group, 'Agricium')).toEqual(['AG'])
    expect(marks(group, 'Processed Food')).toEqual(['PF'])
    // PF is taken: Pressurized Fuel takes its next free mark
    expect(marks(group, 'Pressurized Fuel')).toEqual(['PR'])
    // the names still read as before
    expect(within(group).getByRole('button', { name: /^Edit SCU Pressurized Fuel/ })).toBeInTheDocument()
  })

  it('CONTRACTS: pickup rows and drop-off rows alike', () => {
    manifest('contracts')
    fireEvent.click(screen.getByRole('button', { name: 'EXPAND ALL' }))
    const card = screen.getByRole('group', { name: /^CX-3000/ })
    const pickups = within(card).getAllByRole('row', { name: /^Pickup / })
    const drops = within(card).getAllByRole('row', { name: /^Drop-off / })
    expect(pickups.map((r) => r.querySelector('.cr-commodity .cargo-mark')?.textContent)).toEqual(['PF', 'PR'])
    expect(drops.map((r) => r.querySelector('.cr-commodity .cargo-mark')?.textContent)).toEqual(['PF', 'PR'])
    expect(marks(pickups[0]!, 'Processed Food')).toEqual(['PF'])
    expect(marks(drops[1]!, 'Pressurized Fuel')).toEqual(['PR'])
    expect(marks(screen.getByRole('group', { name: /^CX-2291/ }), 'Agricium')).toEqual(['AG', 'AG'])
  })

  it('PICKUPS: every row', () => {
    manifest('pickups')
    expect(marks(screen.getByRole('row', { name: 'CX-2291 Agricium' }), 'Agricium')).toEqual(['AG'])
    expect(marks(screen.getByRole('row', { name: 'CX-3000 Processed Food' }), 'Processed Food')).toEqual(['PF'])
    expect(marks(screen.getByRole('row', { name: 'CX-3000 Pressurized Fuel' }), 'Pressurized Fuel')).toEqual(['PR'])
  })
})

describe('cargo marks in the Hold lists', () => {
  const codes = commodityCodes({ contracts })
  const row = (id: string, commodity: string, badge: string): ChecklistRow => ({
    id, objectiveId: id.slice(0, id.indexOf('#')), contractId: 'C2', size: 16, commodity, contract: 'CX-3000', destination: 'Seraphim Station', destId: 'seraphim', badge
  })
  const toggles: OffGridToggles = { aboard: new Set(), toggled: new Set(), auto: new Set(), disabled: false, onToggle: () => {} }

  it('LOAD / UNLOAD box rows wear the mark before the commodity; the row still reads by its name', () => {
    for (const title of ['LOAD HERE', 'UNLOAD HERE'] as const) {
      const rows = [row('C2:0#0', 'Processed Food', 'A1'), row('C2:1#0', 'Pressurized Fuel', 'A2')]
      const view = render(
        <StopChecklist
          title={title}
          groups={[{ key: 'seraphim', letter: 'A', destId: 'seraphim', destination: 'Seraphim Station', contract: null, rows, scu: 32, summary: '2× 16 SCU = 32 SCU · 2 BOXES' }]}
          codes={codes}
          checked={new Set()}
          disabled={false}
          selected={null}
          onToggle={() => {}}
          onToggleGroup={() => {}}
          onSelect={() => {}}
        />
      )
      fireEvent.click(screen.getByRole('button', { expanded: false }))
      const list = screen.getByRole('region', { name: title })
      expect([...list.querySelectorAll('.check-body .cargo-mark')].map((b) => b.textContent)).toEqual(['PF', 'PR'])
      expect(within(list).getByText(/Processed Food/).querySelector('.cargo-mark')).toHaveTextContent('PF')
      expect(within(list).getByRole('checkbox', { name: /box A2 Pressurized Fuel$/ })).toBeInTheDocument()
      view.unmount()
    }
  })

  it('off-grid and move-back rows too; a box the hold view does not know shows ??', () => {
    render(
      <OffGridList
        rows={[row('C2:0#0', 'Processed Food', '1'), { ...row('ghost#0', 'ghost#0', '2'), contractId: '', contract: '—' }]}
        moveBack={[row('C2:1#0', 'Pressurized Fuel', '1')]}
        codes={codes}
        selected={null}
        onSelect={() => {}}
        toggles={toggles}
      />
    )
    const off = screen.getByRole('region', { name: 'OFF-GRID' })
    expect([...off.querySelectorAll('.check-body .cargo-mark')].map((b) => b.textContent)).toEqual(['PF', '??'])
    const back = screen.getByRole('region', { name: 'MOVE BACK TO GRID' })
    expect([...back.querySelectorAll('.check-body .cargo-mark')].map((b) => b.textContent)).toEqual(['PR'])
  })
})
