import ReactThreeTestRenderer from '@react-three/test-renderer'
import { useThree } from '@react-three/fiber'
import { render } from '@testing-library/react'
import { Vector3, type PerspectiveCamera } from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ShipHold } from '@core/hold/types'
import { normalizeDirection, sameDirection, type CameraDirection } from '../../src/shared/camera'

// The hold camera's direction is shared by every client: the canvas frames from it and reports where an orbit ends.

vi.hoisted(() => {
  ;(globalThis as unknown as { process: { noDeprecation: boolean } }).process.noDeprecation = true
})

// the WebGL Canvas is a stand-in that keeps only the orbit controls' element: its props (onEnd, ref) are recorded
const orbit = vi.hoisted(() => ({ props: null as null | { onEnd?: () => void; ref?: { current: unknown } } }))
vi.mock('@react-three/fiber', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Canvas: ({ children }: { children: React.ReactNode }) => {
    const controls = (Array.isArray(children) ? children : [children]).find((c) => (c as { props?: { makeDefault?: boolean } })?.props?.makeDefault)
    orbit.props = (controls as { props: typeof orbit.props }).props
    return <canvas />
  }
}))
vi.mock('@react-three/drei', () => ({ Html: () => null, Edges: () => null, OrbitControls: () => null }))
// the size label draws on a 2D canvas, which jsdom lacks: a blank texture stands in
vi.mock('../../src/client/components/hold/sizeLabel', async () => {
  const { Texture } = await import('three')
  return { sizeLabelTexture: () => new Texture() }
})

const { default: HoldCanvas, HoldScene } = await import('../../src/client/components/hold/HoldCanvas')

const hold: ShipHold = {
  ship: 'Test', totalScu: 128, loadableScu: 128, layout: 'sccargo', anchored: false,
  bays: [{ id: 'b1', name: 'Bay', x: 0, y: 0, z: 0, w: 4, l: 8, h: 4, scu: 128, maxSize: null, group: 0, autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0] }]
}
const props = { hold, placements: [], boxes: [], highlight: {}, dimOthers: false, view: 'iso' as const }

/** the direction the camera looks from (toward the camera), as it is drawn */
const lookingFrom = (camera: PerspectiveCamera): CameraDirection => {
  const d = camera.getWorldDirection(new Vector3())
  return normalizeDirection([-d.x, -d.y, -d.z])!
}

beforeEach(() => {
  orbit.props = null
})

describe('the shared hold camera', () => {
  it('reports the direction when an orbit ends', () => {
    const onDirection = vi.fn()
    render(<HoldCanvas {...props} onDirection={onDirection} />)
    const target = new Vector3(1, 2, 3)
    orbit.props!.ref!.current = { enabled: true, target, object: { position: target.clone().add(new Vector3(0, 0, 5)) } }
    orbit.props!.onEnd!()
    expect(onDirection).toHaveBeenCalledTimes(1)
    const [sent] = onDirection.mock.calls[0]! as [CameraDirection]
    expect(sent[0]).toBeCloseTo(0)
    expect(sent[1]).toBeCloseTo(0)
    expect(sent[2]).toBeCloseTo(1)
  })

  it('reports nothing when the camera sits on its target', () => {
    const onDirection = vi.fn()
    render(<HoldCanvas {...props} onDirection={onDirection} />)
    orbit.props!.ref!.current = { enabled: true, target: new Vector3(1, 2, 3), object: { position: new Vector3(1, 2, 3) } }
    orbit.props!.onEnd!()
    expect(onDirection).not.toHaveBeenCalled()
  })

  it('reports nothing when an orbit ends where the shared camera already looks from (a tap, a wheel zoom)', () => {
    const onDirection = vi.fn()
    render(<HoldCanvas {...props} direction={[0, 0, 1]} onDirection={onDirection} />)
    const target = new Vector3(1, 2, 3)
    const controls = { enabled: true, target, object: { position: target.clone().add(new Vector3(0, 0, 2)) } }
    orbit.props!.ref!.current = controls
    orbit.props!.onEnd!()
    expect(onDirection).not.toHaveBeenCalled()
    // a real turn is still reported
    controls.object.position = target.clone().add(new Vector3(2, 0, 0))
    orbit.props!.onEnd!()
    expect(onDirection).toHaveBeenCalledTimes(1)
  })

  it('does not reframe for the echo of the first orbit, before any camera was shared', async () => {
    let camera: PerspectiveCamera | null = null
    const Grab = (): null => {
      camera = useThree((s) => s.camera) as PerspectiveCamera
      return null
    }
    const scene = (direction: CameraDirection | null): React.JSX.Element => (
      <>
        <HoldScene {...props} direction={direction} />
        <Grab />
      </>
    )
    const r = await ReactThreeTestRenderer.create(scene(null))
    const cam = camera!
    // zoomed in on the ISO preset, then the orbit's echo comes back as the first shared direction
    const from = lookingFrom(cam)
    cam.position.add(cam.getWorldDirection(new Vector3()).multiplyScalar(3))
    const zoomed = cam.position.toArray()
    await r.update(scene(normalizeDirection([from[0], from[1] + 0.005, from[2]])!))
    expect(cam.position.toArray()).toEqual(zoomed)
    // another client's angle as the first shared direction is framed
    const r2 = await ReactThreeTestRenderer.create(scene(null))
    const cam2 = camera!
    const before = cam2.position.toArray()
    await r2.update(scene([1, 0, 0]))
    expect(cam2.position.toArray()).not.toEqual(before)
    expect(sameDirection(lookingFrom(cam2), [1, 0, 0])).toBe(true)
  })

  it('frames from the shared direction', async () => {
    let camera: PerspectiveCamera | null = null
    const Grab = (): null => {
      camera = useThree((s) => s.camera) as PerspectiveCamera
      return null
    }
    await ReactThreeTestRenderer.create(
      <>
        <HoldScene {...props} direction={[1, 0, 0]} />
        <Grab />
      </>
    )
    expect(sameDirection(lookingFrom(camera!), [1, 0, 0])).toBe(true)
    // the preset no longer decides: ISO looks from elsewhere
    expect(sameDirection(lookingFrom(camera!), normalizeDirection([0.62, 0.55, 0.78])!, 10)).toBe(false)
  })

  it('does not reframe for its own echo', async () => {
    let camera: PerspectiveCamera | null = null
    const Grab = (): null => {
      camera = useThree((s) => s.camera) as PerspectiveCamera
      return null
    }
    const scene = (direction: CameraDirection): React.JSX.Element => (
      <>
        <HoldScene {...props} direction={direction} />
        <Grab />
      </>
    )
    const r = await ReactThreeTestRenderer.create(scene([1, 0, 0]))
    // zoomed in: the camera moved closer along the same direction
    const cam = camera!
    cam.position.add(cam.getWorldDirection(new Vector3()).multiplyScalar(3))
    const zoomed = cam.position.clone()
    await r.update(scene(normalizeDirection([1, 0.005, 0])!))
    expect(cam.position.toArray()).toEqual(zoomed.toArray())
    // orbited round to look from +z: the echo of that orbit keeps zoom and pan too
    cam.position.set(0.5, 0.2, 7)
    cam.lookAt(0.5, 0.2, 0)
    await r.update(scene(normalizeDirection([0, 0.004, 1])!))
    expect(cam.position.toArray()).toEqual([0.5, 0.2, 7])
    // another client's angle is framed
    await r.update(scene([0, 1, 1]))
    expect(sameDirection(lookingFrom(cam), normalizeDirection([0, 1, 1])!)).toBe(true)
    expect(cam.position.toArray()).not.toEqual([0.5, 0.2, 7])
  })
})

// Bug: the camera reset while boxes were moved. A move changes the issues list under the canvas (its height), may
// bring the OFF-GRID pad in or out, and always brings new placements: none of these may reframe the owner's camera.
describe('a box move keeps the owner camera (HWC)', () => {
  type SetSize = (width: number, height: number) => void
  const mount = async (): Promise<{
    cam: () => PerspectiveCamera
    setSize: () => SetSize
    touched: { current: boolean }
    update: (over: Partial<React.ComponentProps<typeof HoldScene>>) => Promise<void>
  }> => {
    let camera: PerspectiveCamera | null = null
    let resize: SetSize | null = null
    // the orbit controls' start sets it in HoldCanvas; a frame clears it
    const touched = { current: false }
    const Grab = (): null => {
      camera = useThree((s) => s.camera) as PerspectiveCamera
      resize = useThree((s) => s.setSize) as SetSize
      return null
    }
    const scene = (over: Partial<React.ComponentProps<typeof HoldScene>>): React.JSX.Element => (
      <>
        <HoldScene {...props} direction={[1, 0.3, 0.2]} touched={touched} {...over} />
        <Grab />
      </>
    )
    const r = await ReactThreeTestRenderer.create(scene({}), { width: 800, height: 600 })
    touchedNow = touched
    return { cam: () => camera!, setSize: () => resize!, touched, update: (over) => r.update(scene(over)) }
  }
  /** the owner orbits and zooms off the framed view (the controls' start marks the camera touched) */
  let touchedNow: { current: boolean } | null = null
  const ownerMoves = (cam: PerspectiveCamera): number[] => {
    if (touchedNow) touchedNow.current = true
    cam.position.set(3, 9, -4)
    cam.lookAt(0, 0, 0)
    return cam.position.toArray()
  }

  it('(h1, HWC-R7) a resize after the owner orbited or zoomed keeps the camera; only the aspect follows', async () => {
    const m = await mount()
    const kept = ownerMoves(m.cam())
    await ReactThreeTestRenderer.act(async () => m.setSize()(800, 520))
    expect(m.cam().position.toArray()).toEqual(kept)
  })

  it('(HWC-R7) a resize the owner has not touched since the last frame reframes (a tablet turned to portrait)', async () => {
    const m = await mount()
    const framed = m.cam().position.toArray()
    await ReactThreeTestRenderer.act(async () => m.setSize()(360, 600))
    expect(m.cam().position.toArray()).not.toEqual(framed)
    // a frame clears the mark: an orbit after it, then another resize, keeps the camera
    const kept = ownerMoves(m.cam())
    await ReactThreeTestRenderer.act(async () => m.setSize()(800, 600))
    expect(m.cam().position.toArray()).toEqual(kept)
  })

  it('(HWC-R8) another ship whose bay has the same id but another size reframes', async () => {
    const m = await mount()
    const kept = ownerMoves(m.cam())
    const one: ShipHold = { ...hold, ship: 'One', bays: [{ ...hold.bays[0]!, id: 'hold' }] }
    await m.update({ hold: one })
    const kept2 = ownerMoves(m.cam())
    expect(kept2).toEqual(kept)
    const two: ShipHold = { ...hold, ship: 'Two', bays: [{ ...hold.bays[0]!, id: 'hold', w: 10, l: 20 }] }
    await m.update({ hold: two })
    expect(m.cam().position.toArray()).not.toEqual(kept2)
  })

  it('(HWC-R8) the calibration tool nudging a grid of the same ship does not reframe', async () => {
    const m = await mount()
    const kept = ownerMoves(m.cam())
    await m.update({ hold: { ...hold, bays: [{ ...hold.bays[0]!, x: 0.5, z: -0.25 }] } })
    expect(m.cam().position.toArray()).toEqual(kept)
  })

  it('(h2) the OFF-GRID pad coming or going does not reframe', async () => {
    const m = await mount()
    const kept = ownerMoves(m.cam())
    const off = [{ boxId: 'o#0', bayId: 'offgrid', x: 0, y: 0, z: 0, w: 1, l: 1, h: 1, rotated: false }]
    await m.update({ offGrid: off })
    expect(m.cam().position.toArray()).toEqual(kept)
    await m.update({ offGrid: [] })
    expect(m.cam().position.toArray()).toEqual(kept)
  })

  it('(h3/h4) new placements, a new hold object with the same bays, and a selection do not reframe', async () => {
    const m = await mount()
    const kept = ownerMoves(m.cam())
    const moved = [{ boxId: 'a#0', bayId: 'b1', x: 1, y: 0, z: 2, w: 1, l: 1, h: 1, rotated: false }]
    await m.update({ placements: moved, hold: { ...hold, bays: hold.bays.map((b) => ({ ...b })) }, selected: 'a#0' })
    expect(m.cam().position.toArray()).toEqual(kept)
  })

  it('still frames on a preset change and on another ship', async () => {
    const m = await mount()
    const kept = ownerMoves(m.cam())
    await m.update({ direction: [0, 1, 0.01] })
    expect(m.cam().position.toArray()).not.toEqual(kept)
    const kept2 = ownerMoves(m.cam())
    const other: ShipHold = { ...hold, ship: 'Other', bays: [{ ...hold.bays[0]!, id: 'b2', w: 6 }] }
    await m.update({ direction: [0, 1, 0.01], hold: other })
    expect(m.cam().position.toArray()).not.toEqual(kept2)
  })
})
