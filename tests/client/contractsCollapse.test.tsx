import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { ManifestScreen } from '../../src/client/screens/ManifestScreen'
import { CONTRACTS_EXPANDED_KEY } from '../../src/client/components/manifest/ContractsView'
import { contractSummary } from '../../src/client/components/manifest/manifestModel'
import { useBca } from '../../src/client/BcaProvider'
import { objective } from '../builders'
import { bcaApi, contract } from './bcaFixtures'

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

/** two objectives: Agricium and Gold */
const TWO = contract({
  id: 'C2',
  title: 'A very long contract title that the collapsed row has to ellipsize on a narrow tablet',
  reward: 480000,
  objectives: [
    objective({ id: 'C2:0', commodity: 'Agricium', scuTotal: 32, destination: 'seraphim', rawDestination: 'Seraphim Station' }),
    objective({ id: 'C2:1', commodity: 'Gold', scuTotal: 16, destination: 'everus', rawDestination: 'Everus Harbor' }),
    objective({ id: 'C2:2', commodity: 'Agricium', scuTotal: 8, destination: 'everus', rawDestination: 'Everus Harbor' })
  ]
})
const BARE = contract({ id: 'M-1', title: 'Rookie Hauler Needed', reward: null, objectives: [], rawPickup: null })

const render3 = () => {
  const api = mockBca({}, { contracts: { C1: contract(), C2: TWO, 'M-1': BARE } })
  const view = render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
  return { api, view }
}
const header = (title: RegExp): HTMLElement => screen.getByRole('button', { name: title })
const stored = (): unknown => JSON.parse(localStorage.getItem(CONTRACTS_EXPANDED_KEY) ?? 'null')

describe('contractSummary', () => {
  it('counts objectives and SCU and lists each commodity once, in order', () => {
    expect(contractSummary(TWO)).toEqual({ objectives: 3, scu: 56, commodities: ['Agricium', 'Gold'], text: '3 OBJ · 56 SCU · Agricium, Gold' })
    expect(contractSummary(BARE)).toEqual({ objectives: 0, scu: 0, commodities: [], text: '0 OBJ · NO OBJECTIVES' })
  })
})

describe('collapsible contracts (CONTRACTS view)', () => {
  it('every contract starts collapsed: one tappable header with chevron, title, summary, reward and pill', () => {
    render3()
    const card = screen.getByRole('group', { name: /^CX-2291/ })
    const toggle = within(card).getAllByRole('button')[0]!
    expect(toggle.tagName).toBe('BUTTON')
    expect(toggle).toHaveClass('card-toggle')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(within(toggle).getByText('CX-2291')).toHaveClass('ellipsis')
    expect(within(toggle).getByText('1 OBJ · 64 SCU · Agricium')).toBeInTheDocument()
    expect(within(toggle).getByText('210,000 aUEC')).toBeInTheDocument()
    expect(within(toggle).getByText('PLANNED')).toHaveClass('status', 'planned')
    expect(within(card).queryByRole('row')).toBeNull()
    expect(within(card).queryByRole('button', { name: 'EDIT' })).toBeNull()
  })

  it("a tap expands the contract to today's content (pickups, drop-offs, EDIT) and the device remembers it", () => {
    const { api, view } = render3()
    fireEvent.click(header(/^CX-2291/))
    const card = screen.getByRole('group', { name: /^CX-2291/ })
    expect(header(/^CX-2291/)).toHaveAttribute('aria-expanded', 'true')
    const body = document.getElementById(header(/^CX-2291/).getAttribute('aria-controls')!)!
    expect(card).toContainElement(body)
    expect(within(body).getAllByRole('row', { name: /^Pickup / })).toHaveLength(1)
    expect(within(body).getAllByRole('row', { name: /^Drop-off / })).toHaveLength(1)
    fireEvent.click(within(body).getByRole('button', { name: 'EDIT' }))
    expect(api.openContractDetail).toHaveBeenCalledWith('C1')
    expect(stored()).toEqual(['C1'])
    view.unmount()
    render(<ManifestScreen onOpenSettings={() => {}} onAddContract={() => {}} />)
    expect(header(/^CX-2291/)).toHaveAttribute('aria-expanded', 'true')
    expect(header(/^A very long/)).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(header(/^CX-2291/))
    expect(header(/^CX-2291/)).toHaveAttribute('aria-expanded', 'false')
    expect(stored()).toEqual([])
  })

  it('a contract with no objectives shows 0 OBJ · NO OBJECTIVES in amber, an amber border and NEEDS FIX for its pill', () => {
    render3()
    const card = screen.getByRole('group', { name: 'Rookie Hauler Needed · NEEDS FIX' })
    expect(card).toHaveClass('needs-fix')
    expect(within(card).getByText('0 OBJ · NO OBJECTIVES')).toHaveClass('amber')
    expect(within(card).getByText('NEEDS FIX')).toHaveClass('status', 'amber')
    expect(within(card).queryByText('PLANNED')).toBeNull()
    expect(screen.getByRole('group', { name: /^CX-2291/ })).not.toHaveClass('needs-fix')
  })

  it('EXPAND ALL and COLLAPSE ALL sit above the list', () => {
    render3()
    fireEvent.click(screen.getByRole('button', { name: 'EXPAND ALL' }))
    for (const t of [/^CX-2291/, /^A very long/, /^Rookie/]) expect(header(t)).toHaveAttribute('aria-expanded', 'true')
    expect((stored() as string[]).sort()).toEqual(['C1', 'C2', 'M-1'])
    fireEvent.click(screen.getByRole('button', { name: 'COLLAPSE ALL' }))
    for (const t of [/^CX-2291/, /^A very long/, /^Rookie/]) expect(header(t)).toHaveAttribute('aria-expanded', 'false')
    expect(stored()).toEqual([])
  })

  it('forgets the ids of contracts that are gone; a stored value it cannot read counts as none', () => {
    localStorage.setItem(CONTRACTS_EXPANDED_KEY, JSON.stringify(['C1', 'GONE']))
    const { view } = render3()
    expect(header(/^CX-2291/)).toHaveAttribute('aria-expanded', 'true')
    expect(stored()).toEqual(['C1'])
    view.unmount()
    localStorage.setItem(CONTRACTS_EXPANDED_KEY, '{nonsense')
    render3()
    expect(header(/^CX-2291/)).toHaveAttribute('aria-expanded', 'false')
  })
})
