import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { Ship } from '@core/data/reference'
import { ManifestScreen } from '../../src/client/screens/ManifestScreen'
import { RouteScreen } from '../../src/client/screens/RouteScreen'
import { ConfirmMaxBox } from '../../src/client/components/ConfirmMaxBox'
import { HELP } from '../../src/client/help/helpText'
import { useBca } from '../../src/client/BcaProvider'
import { bcaApi, contract, line, planView } from './bcaFixtures'
import { objective } from '../builders'
import css from '../../src/client/theme.css?raw'

// reader asks §3: CONFIRM MAX BOX — a light confirmation for a contract without a max box size

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const mockBca = (...args: Parameters<typeof bcaApi>): ReturnType<typeof bcaApi> => {
  const api = bcaApi(...args)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  localStorage.clear()
})

const TITLE = 'ARC-L1 > Baijini Point, Everus Harbor'
const OPEN = contract({ maxBoxSize: null, title: TITLE })
const LEG = OPEN.objectives[0]!.pickups[0]!.id

/** a plan whose first stop picks 20 SCU of the contract (16 + 4) and whose second stop drops it */
const PLAN20 = (): ReturnType<typeof planView> => {
  const base = planView()
  const [pick, drop] = base.stops
  const stops = [
    { ...pick!, picks: [line({ legId: LEG, scu: 20, boxes: [16, 4] })] },
    { ...drop!, drops: [line({ scu: 20, boxes: [16, 4] })] }
  ]
  return { ...base, stops, nextStop: stops[0]! }
}

const chip = (): HTMLElement | null => screen.queryByRole('button', { name: /^CONFIRM MAX BOX/ })
const panels = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('.max-box-panel'))

describe('CONFIRM MAX BOX chip (Manifest CONTRACTS view)', () => {
  it('an active contract without a max box size shows the amber chip in its row', () => {
    mockBca({}, { contracts: { C1: OPEN } })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    const card = screen.getByRole('group', { name: new RegExp(`^${TITLE.replace(/[.>]/g, '\\$&')}`) })
    const c = within(card).getByRole('button', { name: /^CONFIRM MAX BOX/ })
    expect(c).toHaveClass('chip', 'amber')
    expect(c).toHaveTextContent(/^CONFIRM MAX BOX$/)
  })

  it('a contract with a value, or one that is not active, shows none', () => {
    mockBca({}, { contracts: { C1: contract({ maxBoxSize: 16 }), C9: contract({ id: 'C9', title: 'DONE-1', maxBoxSize: null, status: 'completed' }) } })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(chip()).toBeNull()
  })

  it('tapping the chip opens the size row; 16 sends the edit with value 16', () => {
    const api = mockBca({}, { contracts: { C1: OPEN } })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(screen.queryByRole('button', { name: 'Max box 16 SCU' })).toBeNull()
    fireEvent.click(chip()!)
    const sizes = screen.getByRole('group', { name: `MAX BOX ${TITLE}` })
    expect(within(sizes).getAllByRole('button').map((b) => b.textContent)).toEqual(['1', '2', '4', '8', '16', '24', '32'])
    fireEvent.click(within(sizes).getByRole('button', { name: 'Max box 16 SCU' }))
    expect(api.send).toHaveBeenCalledWith({ type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: null, field: 'maxBoxSize', value: 16 })
  })

  it("offers only the sizes the selected ship takes", () => {
    const ship = { name: 'Small Hauler', containerSizes: [1, 2, 4, 8] } as unknown as Ship
    mockBca({ ships: [ship] }, { contracts: { C1: OPEN }, shipName: 'Small Hauler' })
    render(<ConfirmMaxBox contractId="C1" title={TITLE} estimate={null} variant="chip" />)
    fireEvent.click(chip()!)
    expect(within(screen.getByRole('group', { name: `MAX BOX ${TITLE}` })).getAllByRole('button').map((b) => b.textContent)).toEqual(['1', '2', '4', '8'])
  })

  it('the chip carries the contract.confirmMaxBox help tip', () => {
    mockBca({}, { contracts: { C1: OPEN } })
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(chip()!.closest('[data-help]')).toHaveAttribute('data-help', 'contract.confirmMaxBox')
    expect(HELP['contract.confirmMaxBox']).toEqual({
      title: 'CONFIRM MAX BOX',
      body:
        'The contract screen did not show the largest box size. BCA estimates the boxes largest first (up to 32 SCU) ' +
        'until you confirm it. The SCU total is right either way.'
    })
  })
})

describe('CONFIRM MAX BOX panel (Route stop card)', () => {
  it('a pickup stop of such a contract, nothing collected, shows the panel with its title and estimate', () => {
    const api = mockBca({ plan: PLAN20() }, { contracts: { C1: OPEN } })
    render(<RouteScreen onOpenManifest={() => {}} />)
    const all = panels()
    expect(all).toHaveLength(1)
    const panel = all[0]!
    expect(panel.closest('.stop-card')).toHaveTextContent('Port Tressler')
    expect(panel.querySelector('.max-box-title')).toHaveTextContent(`CONFIRM MAX BOX · ${TITLE}`)
    expect(panel.querySelector('.max-box-estimate')).toHaveTextContent(/^BOXES ESTIMATED LARGEST FIRST: AG 16 \+ 4$/)
    expect(panel.querySelector('[data-help]')).toHaveAttribute('data-help', 'contract.confirmMaxBox')
    expect(panel.textContent).not.toContain('?')
    fireEvent.click(within(panel).getByRole('button', { name: 'Max box 8 SCU' }))
    expect(api.send).toHaveBeenCalledWith({ type: 'field.edit', origin: 'user', contractId: 'C1', objectiveId: null, field: 'maxBoxSize', value: 8 })
  })

  it('groups the estimate by commodity (RK-R16): each cargo mark, then its boxes largest first, in objective order', () => {
    const three = contract({
      maxBoxSize: null,
      title: TITLE,
      objectives: [
        objective({ id: 'C1:0', commodity: 'Aluminum', scuTotal: 20, pickup: 'tressler', destination: 'seraphim' }),
        objective({ id: 'C1:1', commodity: 'Titanium', scuTotal: 26, pickup: 'tressler', destination: 'seraphim' }),
        objective({ id: 'C1:2', commodity: 'Tungsten', scuTotal: 14, pickup: 'tressler', destination: 'seraphim' })
      ]
    })
    const base = planView()
    const [pick, drop] = base.stops
    // the pick lines come in another order, and one objective's boxes in two lines: the panel orders and joins them
    const stops = [
      {
        ...pick!,
        picks: [
          line({ objectiveId: 'C1:2', commodity: 'Tungsten', scu: 14, boxes: [8, 4, 2] }),
          line({ objectiveId: 'C1:1', commodity: 'Titanium', scu: 18, boxes: [16, 2] }),
          line({ objectiveId: 'C1:0', commodity: 'Aluminum', scu: 20, boxes: [16, 4] }),
          line({ objectiveId: 'C1:1', commodity: 'Titanium', scu: 8, boxes: [8] }),
          line({ contractId: 'C2', objectiveId: 'C2:0', commodity: 'Gold', scu: 32, boxes: [32] })
        ]
      },
      { ...drop!, drops: [line({ scu: 60, boxes: [16] })] }
    ]
    mockBca({ plan: { ...base, stops, nextStop: stops[0]! } }, { contracts: { C1: three } })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(panels()[0]!.querySelector('.max-box-estimate')).toHaveTextContent(
      /^BOXES ESTIMATED LARGEST FIRST: AL 16 \+ 4 · TI 16 \+ 8 \+ 2 · TU 8 \+ 4 \+ 2$/
    )
  })

  it('once the contract has a value, the panel disappears', () => {
    mockBca({ plan: PLAN20() }, { contracts: { C1: OPEN } })
    const view = render(<RouteScreen onOpenManifest={() => {}} />)
    expect(panels()).toHaveLength(1)
    mockBca({ plan: PLAN20() }, { contracts: { C1: { ...OPEN, maxBoxSize: 16 } } })
    view.rerender(<RouteScreen onOpenManifest={() => {}} />)
    expect(panels()).toHaveLength(0)
  })

  it('shows no panel once something of the contract was collected', () => {
    mockBca({ plan: PLAN20() }, { contracts: { C1: OPEN }, collected: { [LEG]: 4 } })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(panels()).toHaveLength(0)
  })

  it('a drop-only stop shows no panel', () => {
    mockBca({ plan: PLAN20() }, { contracts: { C1: OPEN } })
    render(<RouteScreen onOpenManifest={() => {}} />)
    const drop = Array.from(document.querySelectorAll<HTMLElement>('.stop-card')).find((c) => c.textContent?.includes('Seraphim Station'))!
    expect(drop.querySelector('.max-box-panel')).toBeNull()
  })
})

describe('CONFIRM MAX BOX at 360 px', () => {
  // jsdom has no layout and vitest does not apply CSS (RK-R1): the wrapping rule itself is checked in the stylesheet
  const rule = (selector: string): string => {
    const at = css.indexOf(`${selector} {`)
    expect(at, `${selector} rule`).toBeGreaterThanOrEqual(0)
    return css.slice(at, css.indexOf('}', at))
  }

  it('the size row wraps and its buttons keep their text inside', () => {
    expect(rule('.max-box-sizes')).toMatch(/flex-wrap:\s*wrap/)
    const button = rule('.max-box-sizes button')
    expect(button).toMatch(/flex:\s*none/)
    expect(button).toMatch(/min-width:\s*var\(--touch\)/)
    expect(button).toMatch(/white-space:\s*nowrap/)
  })

  it('a long title wraps on the panel instead of pushing it wider', () => {
    const title = rule('.max-box-title')
    expect(title).toMatch(/overflow-wrap:\s*anywhere/)
    expect(rule('.max-box-panel')).toMatch(/min-width:\s*0/)
  })
})
