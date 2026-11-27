import ReactThreeTestRenderer from '@react-three/test-renderer'
import { Ray, Raycaster, Vector3, type Intersection, type Object3D } from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bay, BoxPlacement, HoldBox, ShipHold } from '@core/hold/types'
import { HoldScene } from '../../src/client/components/hold/HoldCanvas'

// the owner's report (Polish 3): a Drake Ironclad bay, four 24 SCU boxes in two columns with a gap one box wide
// between them, and a 4 SCU box dragged into that gap. The pointer is a real camera ray, as R3F hands it over.

vi.hoisted(() => {
  ;(globalThis as unknown as { process: { noDeprecation: boolean } }).process.noDeprecation = true
})

vi.mock('@react-three/drei', () => ({
  Html: () => null,
  Edges: ({ color }: { color: string }) => <lineSegments name="outline" userData={{ color }} raycast={() => null} />,
  OrbitControls: () => null
}))
vi.mock('../../src/client/components/hold/sizeLabel', async () => {
  const { Texture } = await import('three')
  return { sizeLabelTexture: () => new Texture() }
})

type Renderer = Awaited<ReturnType<typeof ReactThreeTestRenderer.create>>

// Hold Center 1: 6 across (x), 20 deep (z, exit at z-), 6 high
const bay: Bay = {
  id: 'hc1', name: 'Hold Center 1', x: 0, y: 0, z: 0, w: 6, l: 20, h: 6, scu: 720, maxSize: null, group: 0,
  autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0]
}
const hold: ShipHold = { ship: 'Drake Ironclad', totalScu: 720, loadableScu: 720, layout: 'sccargo', anchored: false, bays: [bay] }
const box = (id: string, size: number): HoldBox => ({ id, size, objectiveId: 'o', contractId: 'c', destId: null, commodity: 'x' })
const big = (id: string, x: number, z: number): BoxPlacement => ({ boxId: id, bayId: 'hc1', x, y: 0, z, w: 2, l: 6, h: 2, rotated: false })
// the 24s at x 0..2 and x 4..6 (two deep each), the gap at x 2..4; the 4 SCU box further in
const placements: BoxPlacement[] = [
  big('p1', 0, 0), big('p2', 0, 6), big('p3', 4, 0), big('p4', 4, 6),
  { boxId: 'm', bayId: 'hc1', x: 0, y: 0, z: 14, w: 2, l: 2, h: 1, rotated: false }
]
const boxes = [box('p1', 24), box('p2', 24), box('p3', 24), box('p4', 24), box('m', 4)]
const props = { hold, placements, boxes, highlight: {}, dimOthers: false, view: 'iso' as const }

// the iso preset looks down along this direction (toward the camera)
const ISO: [number, number, number] = [0.62, 0.55, 0.78]
const placed = { hc1: { position: [10, 3, -20] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number] } }

const sceneOf = (r: Renderer): Object3D => r.scene.instance as unknown as Object3D
const groupOf = (r: Renderer): Object3D => r.scene.findByProps({ name: 'cargo:hc1' }).instance as unknown as Object3D

/**
 * The camera ray onto bay-local point (x, y, z) (cells from the bay's min corner), the camera standing along `from`
 * (toward the camera, in the bay's own axes: the same view of the bay whether or not the grid is placed and turned).
 */
function rayAt(r: Renderer, x: number, z: number, from: [number, number, number] = ISO, y = 0): Ray {
  sceneOf(r).updateMatrixWorld(true)
  const group = groupOf(r)
  const target = group.localToWorld(new Vector3(x - bay.w / 2, y - bay.h / 2, z - bay.l / 2))
  const dir = new Vector3(...from).transformDirection(group.matrixWorld)
  return new Ray(target.clone().addScaledVector(dir, 60), dir.negate())
}

/** what R3F hands a handler: the ray and everything it pierces, nearest first */
function pointer(r: Renderer, ray: Ray): { stopPropagation: () => void; ray: Ray; intersections: Intersection[]; pointerType: string } {
  const caster = new Raycaster(ray.origin, ray.direction)
  return { stopPropagation: () => {}, ray, intersections: caster.intersectObject(sceneOf(r), true), pointerType: 'mouse' }
}

const ghost = (r: Renderer) => r.scene.findAllByProps({ name: 'ghost' })
const ghostColor = (r: Renderer): string =>
  (ghost(r)[0]!.instance as unknown as { material: { color: { getHexString: () => string } } }).material.color.getHexString()
const nextFrame = () => ReactThreeTestRenderer.act(() => new Promise<void>((done) => requestAnimationFrame(() => done())))
const release = () =>
  ReactThreeTestRenderer.act(async () => {
    window.dispatchEvent(new Event('pointerup'))
  })

async function grab(onMoveBox: (p: BoxPlacement) => void, extra: object = {}): Promise<Renderer> {
  const r = await ReactThreeTestRenderer.create(<HoldScene {...props} {...extra} onMoveBox={onMoveBox} />)
  await r.fireEvent(r.scene.findByProps({ name: 'box:m' }), 'pointerDown', { stopPropagation: () => {}, pointerType: 'mouse' })
  return r
}
const moveTo = async (r: Renderer, ray: Ray) => r.fireEvent(r.scene.findByProps({ name: 'drag-plane:hc1' }), 'pointerMove', pointer(r, ray))

describe('dragging a box into the gap between two stacks (owner report, Polish 3)', () => {
  for (const [label, extra] of [['schematic bay', {}], ['calibrated hologram grid', { holo: { placed, hull: null, model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] } } }]] as const) {
    describe(label, () => {
      // from the iso preset the gap's floor hides behind the near stack: what the pointer sees inside the gap is the far
      // stack's inner side, (2, 0.2..2, z)
      it('pointing into the gap from the iso view is a cyan ghost on its floor, and the release commits it there', async () => {
        const moved: BoxPlacement[] = []
        const r = await grab((p) => moved.push(p), extra)
        await moveTo(r, rayAt(r, 2, 3, ISO, 1))
        expect(ghost(r)).toHaveLength(1)
        expect(ghostColor(r)).toBe('4fd1d9')
        await release()
        expect(moved).toHaveLength(1)
        expect(moved[0]).toMatchObject({ boxId: 'm', bayId: 'hc1', x: 2, y: 0, z: 2, w: 2, l: 2, h: 1 })
      })

      it('a pointer anywhere on the gap floor it can see snaps into the gap (a small tolerance), from any side', async () => {
        const all = [2.1, 2.6, 3, 3.4, 3.9]
        // a view tilted across the gap sees only the part of its floor the near stack does not hide
        const views: [[number, number, number], number[]][] = [
          [[0, 1, 0.001], all],
          [[0, 0.6, -0.8], all],
          [[0, 0.6, 0.8], all],
          [[0.3, 1, 0.4], [2.1, 2.6, 3]],
          [[-0.3, 1, 0.4], [3, 3.4, 3.9]]
        ]
        for (const [from, xs] of views) {
          for (const x of xs) {
            const moved: BoxPlacement[] = []
            const r = await grab((p) => moved.push(p), extra)
            await moveTo(r, rayAt(r, x, 3, from))
            expect(ghostColor(r), `${from} ${x}`).toBe('4fd1d9')
            await release()
            expect(moved[0], `${from} ${x}`).toMatchObject({ x: 2, y: 0, z: 2 })
          }
        }
        // the inner side of either stack, seen from the other side's iso view
        for (const [from, x] of [[ISO, 2], [[-0.62, 0.55, 0.78], 4]] as [[number, number, number], number][]) {
          const moved: BoxPlacement[] = []
          const r = await grab((p) => moved.push(p), extra)
          await moveTo(r, rayAt(r, x, 3, from, 1.5))
          await release()
          expect(moved[0], `${from}`).toMatchObject({ x: 2, y: 0, z: 2 })
        }
      })

      it("pointing at the near stack's outer face against the bay wall is never red: the stack's top, cyan", async () => {
        // p3/p4 stand at x 4..6 against the x = 6 wall; the iso camera sees their +x face
        for (const [y, z] of [[1, 3], [0.4, 9], [1.8, 5]] as [number, number][]) {
          const moved: BoxPlacement[] = []
          const r = await grab((p) => moved.push(p), extra)
          await moveTo(r, rayAt(r, 6, z, ISO, y))
          expect(ghostColor(r), `${y} ${z}`).toBe('4fd1d9')
          await release()
          expect(moved[0], `${y} ${z}`).toMatchObject({ x: 4, y: 2 })
        }
      })

      it('pointing at the top of a stack puts the box on it (the top seen, not the floor behind it)', async () => {
        const moved: BoxPlacement[] = []
        const r = await grab((p) => moved.push(p), extra)
        // the top face of p3 (x 4..6, z 0..6) is 2 high
        await moveTo(r, rayAt(r, 5, 3, ISO, 2))
        expect(ghostColor(r)).toBe('4fd1d9')
        await release()
        expect(moved[0]).toMatchObject({ x: 4, y: 2, z: 2 })
      })
    })
  }
})

describe('auto-orientation (Polish 3)', () => {
  it('a box asked turned that fits the gap only unturned goes in unturned: cyan, not red', async () => {
    const moved: BoxPlacement[] = []
    const withSixteen = {
      placements: [...placements, { boxId: 'q', bayId: 'hc1', x: 0, y: 0, z: 14, w: 2, l: 4, h: 2, rotated: false }].filter((p) => p.boxId !== 'm'),
      boxes: [...boxes, box('q', 16)],
      flip: true
    }
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} {...withSixteen} onMoveBox={(p) => moved.push(p)} />)
    await r.fireEvent(r.scene.findByProps({ name: 'box:q' }), 'pointerDown', { stopPropagation: () => {}, pointerType: 'mouse' })
    await moveTo(r, rayAt(r, 3, 4, [0, 1, 0.001]))
    expect(ghostColor(r)).toBe('4fd1d9')
    await release()
    expect(moved[0]).toMatchObject({ boxId: 'q', x: 2, z: 2, w: 2, l: 4, rotated: false })
  })
})

describe('the dragged box never disappears', () => {
  it('before the first move, and off every bay, it stays drawn where it was; a release there commits nothing', async () => {
    const moved: BoxPlacement[] = []
    const r = await grab((p) => moved.push(p))
    expect(r.scene.findAllByProps({ name: 'box:m' })).toHaveLength(1)
    await moveTo(r, rayAt(r, 3, 3))
    // over a bay: the ghost stands in for it
    expect(ghost(r)).toHaveLength(1)
    expect(r.scene.findAllByProps({ name: 'box:m' })).toHaveLength(0)
    // a ray that passes beside the hold, a frame later
    await nextFrame()
    const away = new Ray(new Vector3(500, 60, 500), new Vector3(0, -1, 0))
    await r.fireEvent(r.scene.findByProps({ name: 'drag-catchall' }), 'pointerMove', pointer(r, away))
    expect(ghost(r)).toHaveLength(0)
    expect(r.scene.findAllByProps({ name: 'box:m' })).toHaveLength(1)
    await release()
    expect(moved).toEqual([])
  })

  it('a pointer over the hold that reaches the catch-all (no plane under it) still drives the ghost', async () => {
    const r = await grab(() => {})
    await r.fireEvent(r.scene.findByProps({ name: 'drag-catchall' }), 'pointerMove', pointer(r, rayAt(r, 3, 3)))
    expect(ghostColor(r)).toBe('4fd1d9')
  })

  it('a spot with no legal cell near it shows red at the nearest cell, never nothing', async () => {
    const moved: BoxPlacement[] = []
    // the 24s leave before the moved box: they cannot carry it
    const r = await grab((p) => moved.push(p), { stays: { m: 5, p1: 1, p2: 1, p3: 1, p4: 1 } })
    // straight down onto the middle of p1's top
    await moveTo(r, rayAt(r, 1, 3, [0, 1, 0.001], 2))
    expect(ghost(r)).toHaveLength(1)
    expect(ghostColor(r)).toBe('e5484d')
    expect(r.scene.findAllByProps({ name: 'box:m' })).toHaveLength(0)
    await release()
    expect(moved).toEqual([])
  })
})

describe('smoothness', () => {
  let frames: FrameRequestCallback[] = []
  beforeEach(() => {
    frames = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    vi.stubGlobal('cancelAnimationFrame', () => {})
  })
  afterEach(() => vi.unstubAllGlobals())
  const flush = () =>
    ReactThreeTestRenderer.act(async () => {
      const now = frames
      frames = []
      for (const f of now) f(0)
    })

  it('handles at most one pointer move per animation frame, the latest one', async () => {
    const moved: BoxPlacement[] = []
    const r = await grab((p) => moved.push(p))
    await moveTo(r, rayAt(r, 3, 3))
    // the first move of a frame is shown at once
    expect(ghost(r)).toHaveLength(1)
    await moveTo(r, rayAt(r, 3, 9))
    await moveTo(r, rayAt(r, 3, 12))
    // later moves wait for the frame: the ghost has not moved yet
    const at = (ghost(r)[0]!.instance as unknown as { position: Vector3 }).position.z
    await flush()
    expect((ghost(r)[0]!.instance as unknown as { position: Vector3 }).position.z).toBeGreaterThan(at)
    await flush()
    await release()
    expect(moved[0]).toMatchObject({ x: 2, z: 11 })
  })

  it('holds the current cell until the pointer is clearly in the next one (no flicker on a boundary)', async () => {
    const moved: BoxPlacement[] = []
    const r = await grab((p) => moved.push(p))
    // along the gap: z 3 centres the box at z 2..4; a pointer just past the half-cell boundary keeps it there
    for (const z of [3, 3.55, 3.45, 3.6]) {
      await moveTo(r, rayAt(r, 3, z, [0, 1, 0.001]))
      await flush()
    }
    await release()
    expect(moved[0]).toMatchObject({ x: 2, z: 2 })
  })
})
