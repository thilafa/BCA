import { PerspectiveCamera, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { holdFor } from '@core/hold/grids'
import type { Bay, HoldData, HorizontalFace, ShipHold } from '@core/hold/types'
import gridsJson from '../../data/reference/cargo-grids.json?raw'
import facesJson from '../../data/reference/grid-faces.json?raw'
import { CHIP_EDGE, CHIP_PAD, chipText, FRONT_GAP, holdCompass, placeChip, RAMP_DEPTH, RAMP_GAP, type HoldCompassData } from '../../src/client/components/hold/holdCompass'
import { cameraFrame, frameBounds, type HoldCameraView, type PlacedBays, type Vec3 } from '../../src/client/components/hold/holdGeometry'

const bay = (id: string, over: Partial<Bay> = {}): Bay => ({
  id, name: id, x: 0, y: 0, z: 0, w: 4, l: 8, h: 2, scu: 64, maxSize: null, group: 0,
  autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0], ...over
})
const zMinus = { face: 'z-' as HorizontalFace, known: true }

describe('holdCompass: FRONT', () => {
  it('points toward the bow from past the bow end of the grids, on their floor', () => {
    const bays = [bay('a', { z: 0, l: 8, y: 1 }), bay('b', { z: 8, l: 4 })]
    // centred on the bays' box: z runs -6..6, x -2..2, y -1.5..1.5 (b's floor is the lowest)
    const { front } = holdCompass(bays, false, bays, undefined, zMinus)
    expect(front.face).toBe('z-')
    expect(front.known).toBe(true)
    expect(front.yaw).toBe(0)
    expect(front.position[1]).toBeCloseTo(-1.5)
    expect(front.position[0]).toBeCloseTo(0)
    // the tail stands FRONT_GAP past the bow end (no ramp there), the arrow points further out
    expect(front.position[2] + front.length / 2).toBeCloseTo(-6 - FRONT_GAP)
    expect(front.tip[2]).toBeCloseTo(-6 - FRONT_GAP - front.length)
  })

  it('turns with the bow: x+ points along +x, z+ along +z', () => {
    const bays = [bay('a')]
    const east = holdCompass(bays, false, bays, undefined, { face: 'x+', known: true }).front
    expect(east.yaw).toBeCloseTo(-Math.PI / 2)
    expect(east.tip[0]).toBeGreaterThan(east.position[0])
    expect(east.position[0] - east.length / 2).toBeCloseTo(2 + FRONT_GAP)
    const aft = holdCompass(bays, false, bays, undefined, { face: 'z+', known: false }).front
    expect(aft.yaw).toBeCloseTo(Math.PI)
    expect(aft.known).toBe(false)
    expect(aft.tip[2]).toBeGreaterThan(4)
  })

  it('stands clear of a ramp on the bow side', () => {
    const bays = [bay('a', { exits: ['z-'] })]
    const { front } = holdCompass(bays, false, bays, undefined, zMinus)
    expect(front.position[2] + front.length / 2).toBeCloseTo(-4 - RAMP_GAP - RAMP_DEPTH - FRONT_GAP)
  })

  it('is at least a quarter of the hold along the bow, and solid enough to read edge-on', () => {
    const small = holdCompass([bay('a', { w: 2, l: 2 })], false, [bay('a', { w: 2, l: 2 })], undefined, zMinus).front
    const big = [bay('a', { w: 40, l: 60 })]
    const large = holdCompass(big, false, big, undefined, zMinus).front
    expect(small.length).toBeGreaterThanOrEqual(2)
    expect(large.length).toBeGreaterThanOrEqual(60 / 4)
    expect(large.thick).toBeGreaterThan(0.5)
    expect(small.thick).toBeGreaterThanOrEqual(0.25)
  })

  it('keeps its share of the view when the hologram hull widens the frame', () => {
    const bays = [bay('a')]
    const bare = holdCompass(bays, false, bays, undefined, zMinus)
    const hull: Vec3[] = [
      [-30, -5, -50],
      [30, 5, 50]
    ]
    const holo = holdCompass(bays, false, bays, undefined, zMinus, hull)
    expect(holo.front.length).toBeGreaterThanOrEqual(100 * 0.12 - 1e-9)
    expect(holo.front.length).toBeGreaterThan(bare.front.length)
    const withRamp = [bay('a', { exits: ['z+'] })]
    expect(holdCompass(withRamp, false, withRamp, undefined, zMinus, hull).ramps[0]!.depth).toBeGreaterThan(RAMP_DEPTH)
  })

  it('an absent bow (an older plan) is the convention, not known', () => {
    const bays = [bay('a')]
    expect(holdCompass(bays, false, bays, undefined, undefined).front).toMatchObject({ face: 'z-', known: false })
  })
})

describe('holdCompass: RAMP', () => {
  it('marks an exit that opens out of the hold, not one that opens onto another grid', () => {
    // a (front) z 0..8, b behind it z 9..13: b's z- exit opens onto a
    const bays = [bay('a', { exits: ['z-'] }), bay('b', { z: 9, l: 4, exits: ['z-'] })]
    const { ramps } = holdCompass(bays, false, bays, undefined, zMinus)
    expect(ramps).toHaveLength(1)
    const [r] = ramps
    expect(r!.face).toBe('z-')
    expect(r!.span).toBeCloseTo(4)
    // centred: z runs -6.5..6.5, so a's front face is at -6.5
    expect(r!.position[2]).toBeCloseTo(-6.5 - RAMP_GAP - RAMP_DEPTH / 2)
    expect(r!.position[0]).toBeCloseTo(0)
    expect(r!.position[1]).toBeCloseTo(-1)
  })

  it('no exit data: no ramp (never a guess)', () => {
    const bays = [bay('a'), bay('b', { x: 5 })]
    expect(holdCompass(bays, false, bays, undefined, zMinus).ramps).toEqual([])
  })

  it('marks each entrance: one per side', () => {
    const bays = [bay('a', { exits: ['x-', 'x+', 'z+'] })]
    const faces = holdCompass(bays, false, bays, undefined, zMinus).ramps.map((r) => r.face).sort()
    expect(faces).toEqual(['x+', 'x-', 'z+'])
  })

  it('side-by-side exits on one line are one ramp across both', () => {
    const bays = [bay('a', { exits: ['z-'] }), bay('b', { x: 5, exits: ['z-'] })]
    const { ramps } = holdCompass(bays, false, bays, undefined, zMinus)
    expect(ramps).toHaveLength(1)
    expect(ramps[0]!.span).toBeCloseTo(9)
    expect(ramps[0]!.position[0]).toBeCloseTo(0)
  })

  it('a spun bay opens on its turned side', () => {
    // turned a quarter about y: its local z- side faces world x-
    const bays = [bay('a', { rot: [0, 90, 0], exits: ['z-'] })]
    const { ramps } = holdCompass(bays, false, bays, undefined, zMinus)
    expect(ramps.map((r) => r.face)).toEqual(['x-'])
    expect(ramps[0]!.yaw).toBeCloseTo(Math.PI / 2)
  })

  it('a reference-only bay is no entrance', () => {
    const bays = [bay('a', { autoLoad: false, exits: ['z-'] })]
    expect(holdCompass(bays, false, bays, undefined, zMinus).ramps).toEqual([])
  })

  it('follows calibrated placements', () => {
    const bays = [bay('a', { exits: ['z-'] })]
    const placed: PlacedBays = { a: { position: [10, 3, -20], rotation: [0, 0, 0] } }
    const { ramps, front } = holdCompass(bays, false, bays, placed, zMinus)
    expect(ramps[0]!.position[0]).toBeCloseTo(10)
    expect(ramps[0]!.position[2]).toBeCloseTo(-24 - RAMP_GAP - RAMP_DEPTH / 2)
    expect(front.position[1]).toBeCloseTo(2)
  })
})

describe('holdCompass: framing', () => {
  it('its corners hold the arrow tip, every ramp and every chip anchor with room beyond it', () => {
    const bays = [bay('a', { exits: ['z+'] })]
    const c = holdCompass(bays, false, bays, undefined, zMinus)
    const zs = c.corners.map((p) => p[2])
    const front = c.chips.find((k) => k.key === 'front')!
    const rear = c.chips.find((k) => k.key === 'ramp:z+')!
    expect(front.anchor[2]).toBeLessThan(c.front.tip[2])
    expect(rear.anchor[2]).toBeGreaterThan(4 + RAMP_GAP + RAMP_DEPTH)
    expect(Math.min(...zs)).toBeLessThan(front.anchor[2])
    expect(Math.max(...zs)).toBeGreaterThan(rear.anchor[2])
  })
})

// --- the chips: legible, never on top of each other -------------------------------------------------------------

const holdData = { grids: JSON.parse(gridsJson), faces: JSON.parse(facesJson) } as HoldData
const ship = (name: string): ShipHold => holdFor(name, holdData, 0)
const compassOf = (h: ShipHold, frame: Vec3[] = []): HoldCompassData => holdCompass(h.bays, h.anchored, h.bays, undefined, h.fore, frame)
const texts = (c: HoldCompassData): string[] => c.chips.map(chipText)
const NORMAL: Record<HorizontalFace, Vec3> = { 'x+': [1, 0, 0], 'x-': [-1, 0, 0], 'z+': [0, 0, 1], 'z-': [0, 0, -1] }
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]

/** a chip's size on screen (generous): 14px monospace (0.6em a character plus 0.08em spacing), 3px x 8px padding, 1px border */
const chipSize = (text: string): [number, number] => [text.length * 14 * 0.7 + 18, 14 * 1.2 + 8]

interface Rect {
  text: string
  x0: number
  y0: number
  x1: number
  y1: number
}

/** the chips' rectangles (px) as the hold view draws them, the camera fitted as CameraRig fits it */
function chipRects(h: ShipHold, c: HoldCompassData, view: HoldCameraView, w: number, ht: number, hull: Vec3[]): Rect[] {
  const frame = cameraFrame(view, frameBounds(h.bays, h.anchored, undefined, [...hull, ...c.corners]), 45, w / ht)
  const cam = new PerspectiveCamera(45, w / ht, 0.1, 100000)
  cam.position.set(...frame.position)
  cam.lookAt(...frame.target)
  cam.updateMatrixWorld()
  return c.chips.map((chip) => {
    const p = new Vector3(...chip.anchor).project(cam)
    const anchor: [number, number] = [((p.x + 1) / 2) * w, ((1 - p.y) / 2) * ht]
    const out = new Vector3(...chip.out).transformDirection(cam.matrixWorldInverse)
    const text = chipText(chip)
    const [cw, ch] = chipSize(text)
    const [x, y] = placeChip(anchor, [out.x, out.y], [cw, ch], [w, ht])
    return { text, x0: x - cw / 2, y0: y - ch / 2, x1: x + cw / 2, y1: y + ch / 2 }
  })
}

/** a hologram hull about twice the hold around it, the hold low in it */
function hullAround(c: HoldCompassData): Vec3[] {
  const xs = c.corners.map((p) => p[0])
  const zs = c.corners.map((p) => p[2])
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]
  return [
    [x0 - (x1 - x0) / 2, -4, z0 - (z1 - z0) / 2],
    [x1 + (x1 - x0) / 2, 20, z1 + (z1 - z0) / 2]
  ]
}

/** the layouts the hold view had trouble with: a bow ramp (Ironclad), eight side strips (Hull C), a rear ramp */
const rearRamp: ShipHold = { ...ship('Drake Ironclad'), bays: [bay('a', { w: 8, l: 16, exits: ['z+'] })], anchored: false, fore: zMinus }
const layouts: [string, ShipHold][] = [
  ['Ironclad (ramp at the bow)', ship('Drake Ironclad')],
  ['Hull B (convention bow and two ramps)', ship('MISC Hull B')],
  ['Hull C (eight side strips)', ship('MISC Hull C')],
  ['a rear ramp', rearRamp],
  ['ramps on both long sides (lined up in SIDE)', { ...rearRamp, bays: [bay('a', { w: 8, l: 16, exits: ['x+', 'x-'] })] }],
  ['Argo RAFT (ramps on three sides)', ship('Argo RAFT')]
]

describe('holdCompass: chips', () => {
  it('a ramp on the bow side joins the FRONT chip (Ironclad): one chip, no RAMP of its own', () => {
    const c = compassOf(ship('Drake Ironclad'))
    expect(c.ramps.map((r) => r.face)).toEqual(['z-'])
    expect(texts(c)).toEqual(['FRONT · RAMP'])
    expect(c.chips[0]!.parts.map((p) => p.tone)).toEqual(['green', 'amber'])
    expect(c.chips[0]!.tone).toBe('green')
  })

  it('an unauthored bow reads FRONT in green, like a known bow, with its ramp merged (Hull B)', () => {
    const c = compassOf(ship('MISC Hull B'))
    expect(texts(c)).toEqual(['FRONT · RAMP', 'RAMP'])
    expect(c.chips[0]!.parts[0]).toEqual({ text: 'FRONT', tone: 'green' })
    expect(c.chips[0]!.tone).toBe('green')
    expect(c.chips[1]!.tone).toBe('amber')
  })

  it('several strips on one side are one chip, RAMP ×n (Hull C: eight side strips, two chips)', () => {
    const c = compassOf(ship('MISC Hull C'))
    expect(c.ramps.filter((r) => r.face[0] === 'x')).toHaveLength(8)
    expect(texts(c).sort()).toEqual(['FRONT · RAMP', 'RAMP', 'RAMP ×4', 'RAMP ×4'])
  })

  it('a rear ramp has its own chip at the far end', () => {
    const c = compassOf(rearRamp)
    expect(c.chips.map((k) => [k.key, chipText(k)])).toEqual([
      ['front', 'FRONT'],
      ['ramp:z+', 'RAMP']
    ])
  })

  it.each(layouts)('%s: the FRONT chip stands beyond the arrow tip; a RAMP chip beyond its strips, away from the hold', (_, h) => {
    const c = compassOf(h)
    const front = c.chips.find((k) => k.key === 'front')!
    expect(front.out).toEqual(NORMAL[c.front.face])
    expect(dot(sub(front.anchor, c.front.tip), front.out)).toBeGreaterThan(0)
    for (const chip of c.chips.filter((k) => k.key !== 'front')) {
      expect(chip.out).toEqual(NORMAL[chip.face])
      for (const r of c.ramps.filter((x) => x.face === chip.face)) expect(dot(sub(chip.anchor, r.position), chip.out)).toBeGreaterThan(r.depth / 2)
    }
  })

  it.each(layouts)('%s: no two chip anchors coincide', (_, h) => {
    const bare = compassOf(h)
    for (const c of [bare, compassOf(h, hullAround(bare))])
      for (let i = 0; i < c.chips.length; i++)
        for (let j = i + 1; j < c.chips.length; j++) {
          const [a, b] = [c.chips[i]!.anchor, c.chips[j]!.anchor]
          expect(Math.hypot(a[0] - b[0], a[2] - b[2]), `${chipText(c.chips[i]!)} / ${chipText(c.chips[j]!)}`).toBeGreaterThanOrEqual(3)
        }
  })

  const views: HoldCameraView[] = ['iso', 'top', 'side']
  const screens: [number, number][] = [
    [780, 420],
    [1280, 720]
  ]
  it.each(layouts)('%s: on screen the chips never overlap and stay inside the view, in every view, with and without a hull', (_, h) => {
    const bare = compassOf(h)
    const hull = hullAround(bare)
    for (const [frame, c] of [
      [[], bare],
      [hull, compassOf(h, hull)]
    ] as [Vec3[], HoldCompassData][])
      for (const view of views)
        for (const [w, ht] of screens) {
          const where = `${view} ${w}x${ht}${frame.length ? ' hull' : ''}`
          const rects = chipRects(h, c, view, w, ht, frame)
          for (const r of rects) {
            expect(r.x0, `${where}: ${r.text} left`).toBeGreaterThanOrEqual(CHIP_EDGE - 0.01)
            expect(r.y0, `${where}: ${r.text} top`).toBeGreaterThanOrEqual(CHIP_EDGE - 0.01)
            expect(r.x1, `${where}: ${r.text} right`).toBeLessThanOrEqual(w - CHIP_EDGE + 0.01)
            expect(r.y1, `${where}: ${r.text} bottom`).toBeLessThanOrEqual(ht - CHIP_EDGE + 0.01)
          }
          for (let i = 0; i < rects.length; i++)
            for (let j = i + 1; j < rects.length; j++) {
              const [a, b] = [rects[i]!, rects[j]!]
              const apart = a.x1 + 2 <= b.x0 || b.x1 + 2 <= a.x0 || a.y1 + 2 <= b.y0 || b.y1 + 2 <= a.y0
              expect(apart, `${where}: ${a.text} / ${b.text}`).toBe(true)
            }
        }
  })
})

describe('placeChip', () => {
  it('pushes the chip out until its near edge clears the anchor', () => {
    // pointing right: the chip's left edge CHIP_PAD right of the anchor
    expect(placeChip([400, 300], [1, 0], [100, 24], [800, 600])).toEqual([400 + 50 + CHIP_PAD, 300])
    // pointing up on screen (view-space y up): its bottom edge CHIP_PAD above the anchor
    expect(placeChip([400, 300], [0, 0.8], [100, 24], [800, 600])).toEqual([400, 300 - 12 - CHIP_PAD])
  })

  it('a mark seen end-on leaves the chip centred on its anchor', () => {
    expect(placeChip([400, 300], [0.05, 0.1], [100, 24], [800, 600])).toEqual([400, 300])
  })

  it('keeps the chip inside the view', () => {
    expect(placeChip([790, 10], [1, 1], [100, 24], [800, 600])).toEqual([800 - 50 - CHIP_EDGE, 12 + CHIP_EDGE])
  })
})
