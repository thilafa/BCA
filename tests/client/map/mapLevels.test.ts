import { describe, expect, it } from 'vitest'
import {
  MERGE_PX,
  SPLIT_PX,
  buildTargetTree,
  nextSplit,
  pickTarget,
  resolveSplits,
  soleStop,
  targetOf,
  type LevelBody,
  type LevelMarker,
  type Splits
} from '../../../src/client/components/map/mapLevels'
import { HOVER_INTENT_MS, IDLE, close, deadline, hover, tap, tick } from '../../../src/client/components/map/mapIntent'
import { DOUBLE_TAP_MS } from '../../../src/client/components/map/mapPointer'
import { bodyCard, systemCard } from '../../../src/client/components/map/mapCards'
import type { MapModel } from '../../../src/client/components/map/mapModel'
import type { V3 } from '../../../src/client/components/map/mapGeometry'

// Hurston at 100 with two moons (5 and 8 away) and Everus Harbor 1 off it; a Lagrange station far off
const BODIES: LevelBody[] = [
  { id: 'star', kind: 'star', parent: null, world: [0, 0, 0], r: 2 },
  { id: 'hurston', kind: 'planet', parent: null, world: [100, 0, 0], r: 0.5 },
  { id: 'arial', kind: 'moon', parent: 'hurston', world: [105, 0, 0], r: 0.1 },
  { id: 'aberdeen', kind: 'moon', parent: 'hurston', world: [100, 0, 8], r: 0.1 },
  { id: 'lonely-moon', kind: 'moon', parent: 'not-drawn', world: [-50, 0, 0], r: 0.2 }
]
const MARKERS: LevelMarker[] = [
  { id: 'everus', world: [101, 0, 0], body: 'hurston', stop: true },
  { id: 'body:hurston', world: [100, 0, 0], stop: true },
  { id: 'hur-l1', world: [80, 0, 0], body: null, stop: false },
  { id: 'arial-camp', world: [105, 0, 0], body: 'arial', stop: false }
]
const IDS = MARKERS.map((m) => m.id)
const tree = buildTargetTree(BODIES, MARKERS)

describe('nextSplit (hysteresis)', () => {
  it(`splits at ${SPLIT_PX} px and joins again only below ${MERGE_PX} px`, () => {
    expect(nextSplit(false, SPLIT_PX - 1)).toBe(false)
    expect(nextSplit(false, SPLIT_PX)).toBe(true)
    expect(nextSplit(true, MERGE_PX + 1)).toBe(true)
    expect(nextSplit(true, MERGE_PX - 1)).toBe(false)
  })

  it('a group seen first splits at the midpoint', () => {
    const mid = (SPLIT_PX + MERGE_PX) / 2
    expect(nextSplit(undefined, mid - 1)).toBe(false)
    expect(nextSplit(undefined, mid)).toBe(true)
  })

  it('does not flap while the extent wobbles around a threshold', () => {
    let split = false
    const seen: boolean[] = []
    for (const px of [130, 139, 141, 138, 139, 120, 141, 105, 101, 99, 102, 139]) {
      split = nextSplit(split, px)
      seen.push(split)
    }
    expect(seen).toEqual([false, false, true, true, true, true, true, true, true, false, false, false])
  })
})

describe('buildTargetTree', () => {
  it('groups a planet with its moons and the places of all of them; the star and free places stay out', () => {
    expect(tree.systems.map((s) => [s.root, s.bodies])).toEqual([
      ['hurston', ['hurston', 'arial', 'aberdeen']],
      ['lonely-moon', ['lonely-moon']]
    ])
    expect(tree.markerBody).toEqual(['hurston', 'hurston', null, 'arial'])
  })

  it("measures each group's reach from its centre: a system to its farthest moon edge, a body to its farthest place", () => {
    const hurston = tree.systems.find((s) => s.root === 'hurston')!
    expect(hurston.extent).toBeCloseTo(8.1, 9)
    const bodies = new Map(tree.bodies.map((b) => [b.id, b]))
    expect(bodies.get('hurston')!.extent).toBeCloseTo(1, 9)
    // a body with only places on its surface reaches its own radius
    expect(bodies.get('arial')!.extent).toBeCloseTo(0.1, 9)
  })
})

describe('resolveSplits and targetOf: the level follows the camera distance', () => {
  /** world units per px as from a camera at `d` (fov 45, 800 px tall) */
  const perPxAt = (d: number) => () => (2 * d * Math.tan(Math.PI / 8)) / 800
  const at = (d: number, prev: Splits = new Map()) => resolveSplits(tree, perPxAt(d), prev)
  const targetsOf = (splits: Splits) => ({
    everus: targetOf({ marker: 0 }, tree, splits, IDS)?.key,
    l1: targetOf({ marker: 2 }, tree, splits, IDS)?.key,
    arial: targetOf({ body: 'arial' }, tree, splits, IDS)?.key,
    camp: targetOf({ marker: 3 }, tree, splits, IDS)?.key
  })

  it('far: one target per planet system; a free place is always its own target', () => {
    expect(targetsOf(at(100))).toEqual({ everus: 's:hurston', l1: 'p:hur-l1', arial: 's:hurston', camp: 's:hurston' })
  })

  it('nearer: one per body; close: each place, the body still a target around them', () => {
    expect(targetsOf(at(20))).toEqual({ everus: 'b:hurston', l1: 'p:hur-l1', arial: 'b:arial', camp: 'b:arial' })
    expect(targetsOf(at(2))).toEqual({ everus: 'p:everus', l1: 'p:hur-l1', arial: 'b:arial', camp: 'b:arial' })
    expect(targetOf({ body: 'hurston' }, tree, at(2), IDS)?.key).toBe('b:hurston')
  })

  it('flying in and out passes the same boundary at two distances (hysteresis)', () => {
    // Hurston's system (8.1 units) is 140 px at d ≈ 55.9 and 100 px at d ≈ 78.2
    let splits = at(120)
    const levels: (string | undefined)[] = []
    for (const d of [90, 70, 60, 55, 60, 70, 77, 80, 90]) {
      splits = at(d, splits)
      levels.push(targetsOf(splits).everus)
    }
    expect(levels).toEqual(['s:hurston', 's:hurston', 's:hurston', 'b:hurston', 'b:hurston', 'b:hurston', 'b:hurston', 's:hurston', 's:hurston'])
  })

  it('a pick sphere of no planet or moon and an unknown marker are no target', () => {
    expect(targetOf({ body: 'star' }, tree, at(100), IDS)).toBeNull()
    expect(targetOf({ marker: 99 }, tree, at(100), IDS)).toBeNull()
  })
})

describe('soleStop (I1: a tap on one stop selects it at any level)', () => {
  const stops = [true, false, true]
  it('is the one stop marker under the pointer, whatever bodies or non-stop places are there too', () => {
    expect(soleStop([{ body: 'hurston' }, { marker: 1 }, { marker: 0 }, { marker: 0 }], stops)).toBe(0)
  })
  it('is null with no stop, or with several stops to choose between', () => {
    expect(soleStop([{ body: 'hurston' }, { marker: 1 }], stops)).toBeNull()
    expect(soleStop([{ marker: 0 }, { marker: 2 }], stops)).toBeNull()
    expect(soleStop([], stops)).toBeNull()
  })
})

describe('pickTarget', () => {
  const t = (key: string, level: 'system' | 'body' | 'close') => ({ key, level })
  it('a place wins over a body or system under the same pointer; among equals the nearest on screen', () => {
    const cands = [
      { target: t('b:hurston', 'body'), screen: [100, 100] as [number, number] },
      { target: t('p:everus', 'close'), screen: [130, 100] as [number, number] },
      { target: t('b:arial', 'body'), screen: [160, 100] as [number, number] }
    ]
    expect(pickTarget(cands, [101, 100])?.key).toBe('p:everus')
    expect(pickTarget([cands[0]!, cands[2]!], [150, 100])?.key).toBe('b:arial')
    expect(pickTarget([cands[0]!, cands[2]!], null)?.key).toBe('b:hurston')
    expect(pickTarget([], [0, 0])).toBeNull()
  })
})

describe('pointer intent: hover hints, click cards', () => {
  it(`hover shows only the name hint after the mouse rests ${HOVER_INTENT_MS} ms on a target, never a card`, () => {
    let s = hover(IDLE, 'b:hurston', 0)
    expect(deadline(s)).toBe(HOVER_INTENT_MS)
    expect(tick(s, HOVER_INTENT_MS - 1).hint).toBeNull()
    s = tick(s, HOVER_INTENT_MS)
    expect(s.hint).toBe('b:hurston')
    expect(s.open).toBeNull()
    expect(deadline(s)).toBeNull()
    expect(tick(s, 100_000).open).toBeNull()
  })

  it('passing quickly between nearby bodies shows no hint and never alternates (the flicker)', () => {
    let s = IDLE
    for (let t = 0; t < 1000; t += 40) {
      s = hover(s, t % 80 === 0 ? 'b:hurston' : 'b:arial', t)
      s = tick(s, t)
    }
    expect(s.hint).toBeNull()
  })

  it('moving onto another target hides the hint at once and shows the new one after the intent; off every target hides it', () => {
    let s = tick(hover(IDLE, 'b:hurston', 0), 150)
    s = hover(s, 'b:arial', 200)
    expect(s.hint).toBeNull()
    expect(tick(s, 349).hint).toBeNull()
    s = tick(s, 350)
    expect(s.hint).toBe('b:arial')
    expect(hover(s, null, 400).hint).toBeNull()
  })

  it('M4: a move that changes nothing returns the very same state (the scene does not re-render)', () => {
    const pending = hover(IDLE, 'b:hurston', 0)
    expect(hover(pending, 'b:hurston', 40)).toBe(pending)
    const shown = tick(pending, 150)
    expect(hover(shown, 'b:hurston', 200)).toBe(shown)
    const gone = hover(shown, null, 200)
    expect(hover(gone, null, 240)).toBe(gone)
    expect(hover(IDLE, null, 0)).toBe(IDLE)
  })

  it('a click opens a card and it stays (hovers never change it); another target switches to it; nothing closes it', () => {
    let s = tap(IDLE, 's:hurston', 0)
    expect(s.open).toBe('s:hurston')
    s = tick(hover(s, 'b:arial', 1000), 5000)
    s = tick(hover(s, null, 5000), 50_000)
    expect(s.open).toBe('s:hurston')
    expect(tap(s, 'p:hur-l1', 60_000).open).toBe('p:hur-l1')
    expect(tap(s, null, 60_000).open).toBeNull()
    expect(close(s).open).toBeNull()
    expect(close(IDLE)).toBe(IDLE)
  })

  it('a click on the same target closes its card (a toggle)', () => {
    const s = tap(IDLE, 'b:hurston', 0)
    expect(tap(s, 'b:hurston', 1000).open).toBeNull()
    expect(tap(tap(s, 'b:hurston', 1000), 'b:hurston', 2000).open).toBe('b:hurston')
  })

  it(`the second click of a double click, or a tap within ${DOUBLE_TAP_MS} ms, leaves the card open`, () => {
    const s = tap(IDLE, 'b:hurston', 0)
    expect(tap(s, 'b:hurston', 5000, true)).toBe(s)
    expect(tap(s, 'b:hurston', DOUBLE_TAP_MS - 1)).toBe(s)
    expect(tap(s, 'b:hurston', DOUBLE_TAP_MS).open).toBeNull()
  })
})

const GM = 1e9
const MODEL: MapModel = {
  bodies: [
    { id: 'hurston', name: 'Hurston', pos: [12 * GM, 0, 0], radius: 1e6, kind: 'planet', parent: null, approx: false, outposts: [
      { locationId: 'teasa', name: 'Teasa Spaceport', stopNumbers: [], hasElevator: true, color: null },
      { locationId: 'lorville', name: 'Lorville', stopNumbers: [3], hasElevator: true, color: '#5e8aa7' }
    ] },
    { id: 'arial', name: 'Arial', pos: [12.1 * GM, 0, 0], radius: 0.3e6, kind: 'moon', parent: 'hurston', approx: true, outposts: [] },
    { id: 'magda', name: 'Magda', pos: [12.2 * GM, 0, 0], radius: 0.3e6, kind: 'moon', parent: 'hurston', approx: false, outposts: [
      { locationId: 'hdms', name: 'HDMS-Hahn', stopNumbers: [5], hasElevator: false, color: '#a76b5e' }
    ] }
  ],
  markers: [
    { locationId: 'everus', name: 'Everus Harbor', pos: [12.001 * GM, 0, 0] as V3, kind: 'station', stopNumbers: [1], color: '#6b8f71', approx: false, body: 'hurston', hasElevator: true },
    { locationId: 'hur-l2', name: 'HUR-L2', pos: [11 * GM, 0, 0] as V3, kind: 'station', stopNumbers: [], color: null, approx: false, body: 'hurston', hasElevator: false },
    { locationId: 'body:hurston', name: 'Hurston · Lorville', pos: [12 * GM, 0, 0] as V3, kind: 'outpost', stopNumbers: [3], color: '#5e8aa7', approx: false, body: 'hurston', members: ['lorville'] }
  ],
  routeSegments: [],
  exits: [],
  unplaced: [],
  bounds: { min: [0, 0, 0], max: [0, 0, 0] }
}

describe('zoom-level cards', () => {
  it("a body's card lists its orbital stations and surface outposts, stops first in plan order", () => {
    const card = bodyCard(MODEL, 'hurston')!
    expect(card.places.map((p) => [p.name, p.stopNumbers, p.hasElevator])).toEqual([
      ['Everus Harbor', [1], true],
      ['Lorville', [3], true],
      ['HUR-L2', [], false],
      ['Teasa Spaceport', [], true]
    ])
    // §11: each place's kind, for its icon and label: stations around the body, cities and outposts on it
    expect(card.places.map((p) => p.kind)).toEqual(['station', 'surface', 'station', 'surface'])
    expect(bodyCard(MODEL, 'nowhere')).toBeNull()
  })

  it("a planet system's card lists the planet then each moon, each with only its stops", () => {
    const card = systemCard(MODEL, 'hurston')!
    expect(card.name).toBe('Hurston')
    expect(card.bodies.map((b) => [b.name, b.approx, b.stops.map((s) => s.name)])).toEqual([
      ['Hurston', false, ['Everus Harbor', 'Lorville']],
      ['Arial', true, []],
      ['Magda', false, ['HDMS-Hahn']]
    ])
  })
})
