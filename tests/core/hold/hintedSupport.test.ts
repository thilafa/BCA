import { describe, expect, it } from 'vitest'
import { isSupported } from '@core/hold/support'
import type { Command } from '@core/model/commands'
import { emptyState } from '@core/model/types'
import { Cycle, accept, locId, ref, spotKey } from './cycleHarness'

const C2 = 'Crusader C2 Hercules Starlifter'
const vol = (p: { w: number; l: number; h: number }): number => p.w * p.l * p.h

describe('hinted pickup spots must be supported', () => {
  it('C2: Iron 40 with the 32 unticked at pickup does not confirm the 8 floating', () => {
    const c = new Cycle(emptyState())
    const setup: Command[] = [
      { type: 'ship.select', origin: 'user', name: C2 },
      { type: 'location.setCurrent', origin: 'user', id: locId('Everus Harbor') }
    ]
    accept(setup, 'A', '2026-11-26T09:00:00.000Z', 'Everus Harbor', [['Iron', 40, 'Seraphim Station']], 32)
    c.op('accept', setup)
    const p0 = c.plan()
    const sizeOf = (id: string): number => p0.hold.boxes.find((b) => b.id === id)!.size
    c.completeStop('pickup without the 32', (checks) => ({ ...checks, load: checks.load.filter((id) => sizeOf(id) !== 32) }))
    expect(c.state.aboard['A:0']).toBe(8)
    const confirmed = Object.values(c.state.boxPlacements)
    for (const p of confirmed) {
      const bay = p0.hold.hold!.bays.find((b) => b.id === p.bayId)!
      expect(isSupported(bay, p, confirmed), `${p.boxId} floats at ${spotKey(p)}`).toBe(true)
    }
    // a supported spot is never lost to the rule: nothing but the planner's own 8 may remain, and it is re-planned
    expect(confirmed.every((p) => vol(p) === 8)).toBe(true)
    c.finish('finish')
  })
})
