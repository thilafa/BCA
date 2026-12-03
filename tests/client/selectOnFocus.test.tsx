import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { selectOnFocusProps } from '../../src/client/components/selectOnFocus'
import { LocationPicker } from '../../src/client/components/manifest/LocationPicker'
import { ContractsView } from '../../src/client/components/manifest/ContractsView'
import type { ContractCardModel } from '../../src/client/components/manifest/manifestModel'
import { contract } from './bcaFixtures'
import { objective } from '../builders'

beforeEach(() => vi.clearAllMocks())

describe('selectOnFocusProps', () => {
  it('focus selects all of the content', () => {
    render(<input aria-label="f" defaultValue="12345" {...selectOnFocusProps} />)
    const input = screen.getByLabelText('f') as HTMLInputElement
    fireEvent.focus(input)
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 5])
  })

  it('mouseup keeps a select-all selection but leaves a caret click alone', () => {
    render(<input aria-label="f" defaultValue="12345" {...selectOnFocusProps} />)
    const input = screen.getByLabelText('f') as HTMLInputElement
    input.select()
    expect(fireEvent.mouseUp(input)).toBe(false) // default prevented: the click does not collapse the selection
    input.setSelectionRange(2, 2)
    expect(fireEvent.mouseUp(input)).toBe(true)
  })
})

describe('location search box', () => {
  it('selects its content on focus', () => {
    render(<LocationPicker label="Pickup" value={null} raw={null} locations={[]} onChange={() => {}} />)
    const box = screen.getByLabelText('Search pickup') as HTMLInputElement
    fireEvent.change(box, { target: { value: 'seraph' } })
    fireEvent.focus(box)
    expect([box.selectionStart, box.selectionEnd]).toEqual([0, 6])
  })
})

describe('inline SCU editor', () => {
  it('Enter followed by a click on SET sends one batch', async () => {
    let resolve: (v: string | null) => void = () => {}
    const onSetLegScu = vi.fn(() => new Promise<string | null>((r) => (resolve = r)))
    const o = objective({ id: 'C2:0', commodity: 'Agricium', scuTotal: 300, destination: 'seraphim' })
    const c = contract({ id: 'C2', title: 'CX-3000', objectives: [o] })
    const card: ContractCardModel = {
      contract: c,
      status: { text: 'PLANNED', cls: 'planned' },
      pickups: [{ objective: o, legId: o.pickups[0]!.id, commodity: 'Agricium', location: null, name: 'Port Tressler', unmatched: false, scu: 300, kind: 'known', collected: 0 }],
      dropoffs: []
    }
    render(<ContractsView cards={[card]} codes={new Map()} onEdit={() => {}} onSetLegScu={onSetLegScu} />)
    // every contract starts collapsed
    fireEvent.click(screen.getByRole('button', { name: /^CX-3000/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Edit SCU/ }))
    const input = screen.getByLabelText(/^SCU /)
    fireEvent.change(input, { target: { value: '150' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.click(screen.getByRole('button', { name: 'SET' }))
    expect(onSetLegScu).toHaveBeenCalledTimes(1)
    resolve(null)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'SET' })).toBeNull())
  })
})
