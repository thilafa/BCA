import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { HoldIssues, MAX_BLOCKED_LINES } from '../../src/client/components/hold/HoldIssues'
import type { BoxInfo } from '../../src/client/components/hold/stopView'

const gold: BoxInfo = { id: 'C1:0#0', objectiveId: 'C1:0', contractId: 'C1', size: 8, commodity: 'Gold', contract: 'CX', destination: 'Ruin Station', destId: 'ruin' }
// a box the hold view does not list: boxInfo shows its id as the commodity
const unlisted: BoxInfo = { id: 'OBJ-9:0#2', objectiveId: 'OBJ-9:0', contractId: '', size: 8, commodity: 'OBJ-9:0#2', contract: '—', destination: null, destId: null }

describe('HoldIssues (HWC)', () => {
  it('names a box the view does not list UNKNOWN CARGO, never its id', () => {
    render(<HoldIssues blocked={[{ stopIndex: 0, stop: 'Ruin Station', stuck: [gold, unlisted], liftOut: 2 }]} unplaced={[unlisted]} />)
    const lines = within(screen.getByRole('list', { name: 'Hold issues' })).getAllByRole('listitem')
    expect(lines[0]).toHaveTextContent('AT RUIN STATION: LIFT OUT 2 BOXES FIRST · FOR GOLD, UNKNOWN CARGO')
    expect(lines[1]).toHaveTextContent('UNKNOWN CARGO')
    expect(screen.queryByText(/OBJ-9/)).toBeNull()
  })

  it(`lists the next ${MAX_BLOCKED_LINES} blocked stops and counts the rest in one line`, () => {
    const blocked = [0, 1, 2, 3, 4].map((i) => ({ stopIndex: i, stop: `Stop ${i}`, stuck: [gold], liftOut: 1 }))
    render(<HoldIssues blocked={blocked} unplaced={[]} />)
    const lines = within(screen.getByRole('list', { name: 'Hold issues' })).getAllByRole('listitem')
    expect(lines.map((l) => l.textContent)).toEqual([
      'AT STOP 0: LIFT OUT 1 BOX FIRST · FOR GOLD',
      'AT STOP 1: LIFT OUT 1 BOX FIRST · FOR GOLD',
      'AT STOP 2: LIFT OUT 1 BOX FIRST · FOR GOLD',
      '+2 MORE STOPS'
    ])
  })
})
