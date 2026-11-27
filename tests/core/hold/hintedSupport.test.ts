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
    // the 8 was planned on the unloaded 32's spot: it must not be confirmed floating there
    const floating = 'small-c2:0,2,1'
    expect(Object.values(c.state.boxPlacements).map(spotKey).filter((k) => k.startsWith(floating))).toEqual([])
    // the next plan places it, supported
    const p1 = c.plan()
    const bay = p1.hold.hold!.bays.find((b) => b.id === 'small-c2')!
    const placed = [...p1.hold.initial.placements]
    expect(placed.map((q) => vol(q))).toEqual([8])
    expect(isSupported(bay, placed[0]!, placed)).toBe(true)
    expect(p1.hold.warnings).toEqual([])
    c.finish('finish')
  })
})
