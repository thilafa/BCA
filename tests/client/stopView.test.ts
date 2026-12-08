import { describe, expect, it } from 'vitest'
import type { BoxPlacement, HoldStep, ShipHold } from '@core/hold/types'
import { emptyState } from '@core/model/types'
import { achievableScu, arrivalOf, boxesForScu, boxInfo, blockedStops, holdCargo, holdLegend, nextDrop, unplacedOf } from '../../src/client/components/hold/stopView'
import { contract, LOCATIONS } from './bcaFixtures'

const boxes = (...sizes: number[]) => sizes.map((size, k) => ({ id: `o#${k}`, size }))

describe('boxesForScu', () => {
  it('takes whole boxes in order up to the amount', () => {
    expect(boxesForScu(boxes(16, 16, 16), 32)).toEqual(['o#0', 'o#1'])
    expect(boxesForScu(boxes(16, 16, 16), 31)).toEqual(['o#0'])
    expect(boxesForScu(boxes(16, 16, 16), 0)).toEqual([])
  })

  it('skips a box that would overshoot so a smaller one can make up the amount', () => {
    expect(boxesForScu(boxes(32, 8), 8)).toEqual(['o#1'])
  })

  it('finds an exact combination when walking in order would miss it, preferring earlier boxes', () => {
    // 8 first in pull order: 32 needs the second box alone
    expect(boxesForScu(boxes(8, 32), 32)).toEqual(['o#1'])
    expect(boxesForScu(boxes(8, 16, 16, 32), 48)).toEqual(['o#1', 'o#3'])
    expect(boxesForScu(boxes(8, 32), 40)).toEqual(['o#0', 'o#1'])
  })
})

describe('achievableScu', () => {
  it('lists every SCU whole boxes can add up to, ascending', () => {
    expect(achievableScu(boxes(8, 32))).toEqual([0, 8, 32, 40])
    expect(achievableScu(boxes(16, 16, 16))).toEqual([0, 16, 32, 48])
    expect(achievableScu([])).toEqual([0])
  })
})

describe('boxInfo', () => {
  const c = contract()
  const state = { ...emptyState(), contracts: { [c.id]: c } }
  const byId = new Map(LOCATIONS.map((l) => [l.id, l]))

  it('names the commodity, contract title and destination', () => {
    const view = { boxes: [{ id: 'C1:0#0', size: 16, objectiveId: 'C1:0', contractId: 'C1', destId: 'seraphim', commodity: 'Agricium' }], boxSizes: {} }
    expect(boxInfo('C1:0#0', view, state, byId)).toEqual({
      id: 'C1:0#0', objectiveId: 'C1:0', contractId: 'C1', size: 16, commodity: 'Agricium', contract: 'CX-2291', destination: 'Seraphim Station', destId: 'seraphim'
    })
  })

  it('still shows the id and size of a box the view does not list', () => {
    expect(boxInfo('C1:0#1', { boxes: [], boxSizes: { 'C1:0': [16, 8] } }, state, byId)).toMatchObject({ objectiveId: 'C1:0', size: 8, destination: null, destId: null })
  })
})

describe('holdLegend', () => {
  const byId = new Map(LOCATIONS.map((l) => [l.id, l]))
  const held = (id: string, destId: string | null) => ({ id, size: 16, objectiveId: 'o', contractId: 'c', destId, commodity: 'x' })
  const at = (boxId: string) => ({ boxId, bayId: 'b', x: 0, y: 0, z: 0, w: 2, l: 4, h: 2, rotated: false })
  const boxes = [held('a', 'tressler'), held('b', 'seraphim'), held('c', 'everus'), held('d', null), held('e', 'tressler'), held('f', 'ghost')]

  // the route drops at Seraphim (A), then Port Tressler (B); Everus Harbor is on view but never dropped at (C)
  const letters = new Map([['seraphim', 'A'], ['tressler', 'B'], ['everus', 'C']])

  it('keys each destination on view once with its letter and box count, in letter (drop) order, unknown (?) last; the next drop is marked', () => {
    const legend = holdLegend(['a', 'b', 'c', 'd', 'e'].map(at), boxes, byId, letters, 'tressler')
    expect(legend.map((e) => [e.letter, e.name, e.count, e.next])).toEqual([
      ['A', 'Seraphim Station', 1, false],
      ['B', 'Port Tressler', 2, true],
      ['C', 'Everus Harbor', 1, false],
      ['?', 'UNKNOWN DESTINATION', 1, false]
    ])
    expect(legend[0]!.key).toBe('seraphim')
    expect(legend[3]!.key).toBeNull()
  })

  it('lists only boxes in the view and names an unlisted location by its id', () => {
    expect(holdLegend([at('f')], boxes, byId, letters).map((e) => [e.letter, e.name])).toEqual([['?', 'ghost']])
    expect(holdLegend([], boxes, byId, letters)).toEqual([])
  })
})

describe('holdCargo', () => {
  const held = (id: string, commodity: string, size = 16) => ({ id, size, objectiveId: 'o', contractId: 'c', destId: 'seraphim', commodity })
  const at = (boxId: string) => ({ boxId, bayId: 'b', x: 0, y: 0, z: 0, w: 2, l: 2, h: 1, rotated: false })
  const boxes = [held('a', 'Pressurized Ice', 32), held('b', 'Gold', 8), held('c', 'pressurized ice ', 1), held('d', 'Scrap', 2), held('e', 'Gold', 16), held('f', '')]
  // the run's marks, in the order they were handed out
  const codes = new Map([['gold', 'GO'], ['hydrogen', 'HY'], ['pressurized ice', 'PI']])

  it('one entry per commodity on view, in code-map order: its mark, name, SCU total and box count', () => {
    expect(holdCargo(['a', 'b', 'c', 'e'].map(at), boxes, codes)).toEqual([
      { key: 'gold', mark: 'GO', name: 'Gold', scu: 24, count: 2 },
      { key: 'pressurized ice', mark: 'PI', name: 'Pressurized Ice', scu: 33, count: 2 }
    ])
  })

  it('lists only boxes in the view', () => {
    expect(holdCargo([at('b')], boxes, codes).map((e) => [e.mark, e.scu, e.count])).toEqual([['GO', 8, 1]])
    expect(holdCargo([], boxes, codes)).toEqual([])
  })

  it('a commodity without a mark comes after the marked ones as ??; a box the view does not list, or one with no name, is UNKNOWN CARGO, last', () => {
    expect(holdCargo(['stray', 'd', 'f', 'b'].map(at), boxes, codes)).toEqual([
      { key: 'gold', mark: 'GO', name: 'Gold', scu: 8, count: 1 },
      { key: 'scrap', mark: '??', name: 'Scrap', scu: 2, count: 1 },
      // the stray box: its size is its drawn volume (2 x 2 x 1)
      { key: '', mark: '??', name: 'UNKNOWN CARGO', scu: 20, count: 2 }
    ])
  })
})

describe('nextDrop', () => {
  const step = (unload: string[]): HoldStep => ({ stopIndex: 0, placements: [], load: [], unload: unload.map((boxId, i) => ({ boxId, order: i + 1 })), offGrid: [], moveBack: [], unplaced: [], concessions: [] })
  const stops = [{ locationId: 'everus' }, { locationId: 'seraphim' }, { locationId: 'tressler' }]

  it('is the first stop, from the one shown on, that unloads a box on view', () => {
    const steps = [step(['gone']), step(['b']), step(['a'])]
    expect(nextDrop(stops, steps, 0, new Set(['a', 'b']))).toBe('seraphim')
    expect(nextDrop(stops, steps, 2, new Set(['a', 'b']))).toBe('tressler')
    expect(nextDrop(stops, steps, 0, new Set(['a']))).toBe('tressler')
    expect(nextDrop(stops, steps, 0, new Set())).toBeUndefined()
  })
})

describe('arrivalOf', () => {
  it('is the initial hold for the first stop, then the hold the previous stop leaves', () => {
    const initial = { placements: [], offGrid: [], moveBack: [], unplaced: ['a'], concessions: [] }
    const step = (i: number): HoldStep => ({ stopIndex: i, placements: [], load: [], unload: [], offGrid: [], moveBack: [], unplaced: [`s${i}`], concessions: [] })
    const view = { initial, steps: [step(0), step(1)] }
    expect(arrivalOf(view, 0)).toBe(initial)
    expect(arrivalOf(view, 1)).toBe(view.steps[0])
  })
})

describe('unplacedOf', () => {
  it('lists boxes without a spot on arrival and after the stop, each once (no stacking across the two)', () => {
    expect(unplacedOf({ unplaced: ['a', 'b'] }, { unplaced: ['a', 'c'] })).toEqual(['a', 'b', 'c'])
  })
})

describe('blockedStops', () => {
  const ship: ShipHold = {
    ship: 'T', totalScu: 64, loadableScu: 64, layout: 'sccargo', anchored: false,
    bays: [{ id: 'bay', name: 'Bay', x: 0, y: 0, z: 0, w: 2, l: 8, h: 4, scu: 64, maxSize: null, group: 0, autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0] }]
  }
  const at = (boxId: string, z: number, y = 0): BoxPlacement => ({ boxId, bayId: 'bay', x: 0, y, z, w: 2, l: 2, h: 2, rotated: false })
  const step = (i: number, unload: string[], placements: BoxPlacement[]): HoldStep => ({
    stopIndex: i, placements, load: [], unload: unload.map((boxId, k) => ({ boxId, order: k + 1 })), offGrid: [], moveBack: [], unplaced: [], concessions: []
  })
  it('one entry per stop from `from` on whose unload is blocked on arrival there; none without a ship', () => {
    // stop 0 drops `a` (under `s`); stop 1 drops `b` (under `s`); stop 2 drops `s`
    const initial = { placements: [at('a', 0), at('b', 2), { ...at('s', 0), y: 2 }], offGrid: [], moveBack: [], unplaced: [], concessions: [] }
    const steps = [step(0, ['a'], [at('b', 2), { ...at('s', 2), y: 2 }]), step(1, ['b'], [at('s', 4)]), step(2, ['s'], [])]
    const view = { initial, steps }
    expect(blockedStops(ship, view, 0)).toEqual([
      { stopIndex: 0, stuck: ['a'], liftOut: ['s'] },
      { stopIndex: 1, stuck: ['b'], liftOut: ['s'] }
    ])
    expect(blockedStops(ship, view, 1).map((b) => b.stopIndex)).toEqual([1])
    expect(blockedStops(null, view, 0)).toEqual([])
  })
})
