import ReactThreeTestRenderer from '@react-three/test-renderer'
import { useState } from 'react'
import { useThree } from '@react-three/fiber'
import { BoxGeometry, FrontSide, Mesh, MeshBasicMaterial, PerspectiveCamera, Ray, Raycaster, Vector3, type Object3D } from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { holoSeed, type HoloEntry } from '@core/hold/holoCalibration'
import { OFFGRID_BAY, type Bay, type BoxPlacement, type HoldBox, type ShipHold } from '@core/hold/types'
import { CARRIER_NOTE, HoldScene, holoView, LOADING_HOLOGRAM, NO_GRID_DATA, resolveHologram } from '../../src/client/components/hold/HoldCanvas'
import { commodityColors } from '@core/model/commodityColors'
import { boxFill, brightFill, dimmedFill } from '../../src/client/components/hold/holdGeometry'
import { prepareHull } from '../../src/client/components/hold/holoHull'
import { locationColor, setLocationColors } from '../../src/client/components/locationColors'

// the test renderer's CJS build require()s three, which logs a one-off deprecation warning
vi.hoisted(() => {
  ;(globalThis as unknown as { process: { noDeprecation: boolean } }).process.noDeprecation = true
})

// drei's Html needs a real DOM canvas parent; the scene graph is what is under test here (each Html's
// props are recorded: where it attaches its element)
const html = vi.hoisted(() => ({ portals: [] as unknown[], children: [] as unknown[] }))
vi.mock('@react-three/drei', () => ({
  Html: ({ portal, children }: { portal?: unknown; children?: unknown }) => {
    html.portals.push(portal)
    html.children.push(children)
    return null
  },
  // like drei's own Edges, the outline is never a pick target
  Edges: ({ color, opacity }: { color: string; opacity?: number }) => <lineSegments name="outline" userData={{ color, opacity }} raycast={() => null} />,
  OrbitControls: () => null
}))

// the mark label draws on a 2D canvas, which jsdom lacks: a blank texture stands in, recording its mark and plate
const labels = vi.hoisted(() => ({ texts: [] as string[], disposed: 0 }))
vi.mock('../../src/client/components/hold/markLabel', async () => {
  const { Texture } = await import('three')
  return {
    markLabelTexture: (mark: string, plate?: string) => {
      labels.texts.push(mark)
      const texture = new Texture()
      texture.userData = { mark, plate }
      // the real texture is cached per mark and plate and shared by every box wearing it: nothing may free it
      texture.dispose = () => {
        labels.disposed += 1
      }
      return texture
    }
  }
})

const bay: Bay = {
  id: 'b1', name: 'Bay', x: 0, y: 0, z: 0, w: 4, l: 8, h: 4, scu: 128, maxSize: null, group: 0,
  autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0]
}
const hold: ShipHold = { ship: 'Test', totalScu: 128, loadableScu: 128, layout: 'sccargo', anchored: false, bays: [bay] }
const box = (id: string, destId: string | null, commodity = 'x'): HoldBox => ({ id, size: 4, objectiveId: 'o', contractId: 'c', destId, commodity })
const place = (boxId: string, x: number): BoxPlacement => ({ boxId, bayId: 'b1', x, y: 0, z: 0, w: 2, l: 2, h: 1, rotated: false })

/** the pointer's ray, straight down through world (x, z), as R3F hands it to a handler */
const down = (x: number, z: number): Ray => new Ray(new Vector3(x, 50, z), new Vector3(0, -1, 0))

// a drag handles one pointer move per animation frame: here every frame comes at once
beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0)
    return 0
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  setLocationColors({})
})

const props = {
  hold,
  placements: [place('a', 0), place('b', 2)],
  boxes: [box('a', 'seraphim'), box('b', null)],
  highlight: { a: 'A' } as Record<string, string>,
  dimOthers: true,
  view: 'iso' as const
}

describe('HoldScene', () => {
  it('draws the bay and one mesh per placed box, and no EXIT strip (the planner still uses the exit side)', async () => {
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} />)
    expect(r.scene.findByProps({ name: 'bay:b1' })).toBeTruthy()
    expect(r.scene.findAllByProps({ name: 'exit:b1' })).toHaveLength(0)
    expect(r.scene.findAllByProps({ name: 'box:a' })).toHaveLength(1)
    expect(r.scene.findAllByProps({ name: 'box:b' })).toHaveLength(1)
  })

  it('draws a 1-SCU floor grid and a height ruler on every bay as one line geometry each', async () => {
    const two: ShipHold = { ...hold, bays: [bay, { ...bay, id: 'wall', x: 6, w: 2, floor: 'x-' }] }
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} hold={two} />)
    const vertices = (name: string) =>
      (r.scene.findByProps({ name }).instance as unknown as { geometry: { getAttribute: (a: string) => { count: number } } }).geometry.getAttribute('position').count
    // (4 + 1) + (8 + 1) lines, two vertices each
    expect(vertices('floor-grid:b1')).toBe(28)
    // wall floor x-: the lattice spans y (4) and z (8)
    expect(vertices('floor-grid:wall')).toBe(28)
    // spine + ticks at 0..4
    expect(vertices('ruler:b1')).toBe(12)
    expect(vertices('ruler:wall')).toBe(2 + 3 * 2)
  })

  it('draws SCU seams on every box', async () => {
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} />)
    const seams = r.scene.findByProps({ name: 'box:a' }).findAllByProps({ name: 'seams' })
    expect(seams).toHaveLength(1)
    // a 2 x 2 x 1 box: one interior boundary across x and one across z, on four faces each
    const count = (seams[0]!.instance as unknown as { geometry: { getAttribute: (a: string) => { count: number } } }).geometry.getAttribute('position').count
    expect(count).toBe(8 * 2)
  })

  it('lays the cargo mark on the top and the four sides of every box, never the floor face', async () => {
    labels.texts = []
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} />)
    for (const id of ['a', 'b']) {
      const faces = r.scene
        .findByProps({ name: `box:${id}` })
        .findAllByProps({ name: 'mark-label' })
        .map((n) => (n.props.userData as { face: string }).face)
      expect(faces.sort()).toEqual(['top', 'x+', 'x-', 'z+', 'z-'])
    }
    expect(labels.texts).toContain('??')
    // the box's shape tells its size: no label names it
    expect(r.scene.findAllByProps({ name: 'size-label' })).toHaveLength(0)
  })

  it("prints each box's cargo mark, the same mark on every face of a box: ?? for a box the view does not list or a commodity without a mark", async () => {
    labels.texts = []
    const codes = new Map([['pressurized ice', 'PI'], ['gold', 'GO']])
    const r = await ReactThreeTestRenderer.create(
      <HoldScene
        {...props}
        placements={[place('a', 0), place('b', 2), { ...place('c', 0), z: 2 }, { ...place('stray', 2), z: 2 }]}
        boxes={[box('a', 'seraphim', 'Pressurized Ice'), box('b', null, ' GOLD '), box('c', 'seraphim', 'Scrap'), box('pad', 'seraphim', 'Gold')]}
        offGrid={[{ boxId: 'pad', bayId: OFFGRID_BAY, x: 0, y: 0, z: 0, w: 2, l: 2, h: 1, rotated: false }]}
        codes={codes}
      />
    )
    const label = (id: string) => r.scene.findByProps({ name: `box:${id}` }).findAllByProps({ name: 'mark-label' })
    for (const id of ['a', 'b', 'c', 'stray', 'pad']) expect(label(id)).toHaveLength(5)
    // every face of a box wears the one mark
    const marks = (id: string): string[] => [...new Set(label(id).map((n) => (n.props.userData as { mark: string }).mark))]
    expect(marks('a')).toEqual(['PI'])
    expect(marks('b')).toEqual(['GO'])
    expect(marks('c')).toEqual(['??'])
    expect(marks('stray')).toEqual(['??'])
    // an off-grid box wears the same labels
    expect(marks('pad')).toEqual(['GO'])
    expect(new Set(labels.texts)).toEqual(new Set(['PI', 'GO', '??']))
  })

  /** the plate colours a box's mark labels are drawn on */
  const platesOf = (r: Awaited<ReturnType<typeof ReactThreeTestRenderer.create>>, id: string): string[] => [
    ...new Set(
      r.scene
        .findByProps({ name: `box:${id}` })
        .findAllByProps({ name: 'mark-label' })
        .map((n) => (n.instance as unknown as { material: { map: { userData: { plate?: string } } } }).material.map.userData.plate!)
    )
  ]
  const colorOfBox = (r: Awaited<ReturnType<typeof ReactThreeTestRenderer.create>>, id: string): string =>
    '#' + (r.scene.findByProps({ name: `box:${id}` }).instance as unknown as { material: { color: { getHexString: () => string } } }).material.color.getHexString()

  it('each label\'s plate is the colour the box is drawn with: its destination colour, its lighter tint when bright', async () => {
    setLocationColors({ seraphim: 3, tressler: 5 })
    const two = [box('a', 'seraphim'), box('b', 'tressler')]
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} boxes={two} dimOthers={false} highlight={{}} bright={['a']} />)
    expect(platesOf(r, 'a')).toEqual([brightFill(boxFill(3))])
    expect(platesOf(r, 'b')).toEqual([boxFill(5)])
    expect(colorOfBox(r, 'b')).toBe(boxFill(5))
    // a dimmed box: the plate takes the dimmed tint too
    const dim = await ReactThreeTestRenderer.create(<HoldScene {...props} boxes={two} />)
    expect(platesOf(dim, 'b')).toEqual([dimmedFill(boxFill(5))])
    expect(colorOfBox(dim, 'b')).toBe(dimmedFill(boxFill(5)))
  })

  describe('COLOR BY', () => {
    const cargoColors = commodityColors(new Map([['gold', 'GO'], ['iron', 'IR']]))
    const cargo = {
      ...props,
      dimOthers: false,
      highlight: {},
      placements: [place('a', 0), place('b', 2), { ...place('stray', 0), z: 2 }],
      boxes: [box('a', 'seraphim', 'Gold'), box('b', 'seraphim', ' IRON ')],
      cargoColors
    }

    it('COLOR BY · CARGO: a box takes its commodity\'s colour, two commodities to one destination differ, a box the view does not list is steel', async () => {
      setLocationColors({ seraphim: 3 })
      const r = await ReactThreeTestRenderer.create(<HoldScene {...cargo} colorBy="cargo" />)
      expect(colorOfBox(r, 'a')).toBe(boxFill(1))
      expect(colorOfBox(r, 'b')).toBe(boxFill(2))
      expect(colorOfBox(r, 'a')).not.toBe(colorOfBox(r, 'b'))
      expect(colorOfBox(r, 'stray')).toBe(boxFill(null))
      expect(platesOf(r, 'b')).toEqual([boxFill(2)])
    })

    it('COLOR BY absent paints by destination (the overlay card, the calibration tool)', async () => {
      setLocationColors({ seraphim: 3 })
      const r = await ReactThreeTestRenderer.create(<HoldScene {...cargo} />)
      expect(colorOfBox(r, 'a')).toBe(boxFill(3))
      expect(colorOfBox(r, 'b')).toBe(boxFill(3))
      const explicit = await ReactThreeTestRenderer.create(<HoldScene {...cargo} colorBy="location" />)
      expect(colorOfBox(explicit, 'b')).toBe(boxFill(3))
    })

    it('COLOR BY · CARGO keeps the amber outline on a box whose destination is unknown', async () => {
      const r = await ReactThreeTestRenderer.create(<HoldScene {...cargo} boxes={[box('a', 'seraphim', 'Gold'), box('b', null, 'Gold')]} colorBy="cargo" />)
      expect(colorOfBox(r, 'b')).toBe(boxFill(1))
      const outlines = r.scene.findByProps({ name: 'box:b' }).findAllByProps({ name: 'outline' }).map((n) => (n.props.userData as { color: string }).color)
      expect(outlines).toEqual(['#f2a53a'])
    })
  })

  it('never picks a decoration: a ray past seams, floor grid, ruler and labels hits only solid meshes', async () => {
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} />)
    const scene = r.scene.instance as unknown as Object3D
    scene.updateMatrixWorld(true)
    const hit = (x: number, z: number): Object3D[] =>
      new Raycaster(new Vector3(x, 10, z), new Vector3(0, -1, 0)).intersectObject(scene, true).map((i) => i.object)
    // straight down through box a (bay at the origin: box a spans x -2..0, z -4..-2) and over bare floor
    for (const objects of [hit(-1, -3), hit(1.5, 3.5), hit(-2.4, -4)]) {
      expect(objects.filter((o) => (o as { isLine?: boolean }).isLine).map((o) => o.name)).toEqual([])
      expect(objects.filter((o) => o.name === 'mark-label')).toEqual([])
    }
    expect(hit(-1, -3).some((o) => o.name === 'box:a')).toBe(true)
  })

  it('desaturates dimmed boxes toward steel; highlighted boxes keep their full destination color', async () => {
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} boxes={[box('a', 'seraphim'), box('b', 'tressler')]} />)
    const color = (id: string) =>
      '#' + (r.scene.findByProps({ name: `box:${id}` }).instance as unknown as { material: { color: { getHexString: () => string } } }).material.color.getHexString()
    expect(color('a')).toBe(boxFill(locationColor('seraphim')))
    expect(color('b')).toBe(dimmedFill(boxFill(locationColor('tressler'))))
  })

  it('dims boxes that are not highlighted and outlines highlighted and unknown ones', async () => {
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} />)
    const material = (id: string) => (r.scene.findByProps({ name: `box:${id}` }).instance as unknown as { material: { opacity: number } }).material
    expect(material('a').opacity).toBe(1)
    expect(material('b').opacity).toBe(0.7)
    const outlines = r.scene.findAllByProps({ name: 'outline' }).map((n) => (n.props.userData as { color: string }).color)
    expect(outlines.sort()).toEqual(['#dce0d8', '#f2a53a'])
  })

  it('badges a highlighted box with its pull-order number, and no other box (Polish 3: no group letters in 3D)', async () => {
    const badges = () =>
      html.children
        .filter((c) => (c as { props?: { className?: string } })?.props?.className === 'hold-badge')
        .map((c) => (c as { props: { children: unknown } }).props.children)
    html.children = []
    await ReactThreeTestRenderer.create(<HoldScene {...props} highlight={{ a: '2' }} />)
    expect(badges()).toEqual(['2'])
    // highlighted without a number (AFTER LOADING): outlined and undimmed, no badge
    html.children = []
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} highlight={{ a: '' }} />)
    expect(badges()).toEqual([])
    expect((r.scene.findByProps({ name: 'box:a' }).instance as unknown as { material: { opacity: number } }).material.opacity).toBe(1)
    expect(r.scene.findByProps({ name: 'box:a' }).findAllByProps({ name: 'outline' })).toHaveLength(1)
  })

  describe('brightened and faded boxes (Polish 3: a hovered or pinned group or destination)', () => {
    const materialOf = (r: Renderer, id: string) =>
      (r.scene.findByProps({ name: `box:${id}` }).instance as unknown as { material: { opacity: number; color: { getHexString: () => string } } }).material
    const outlineOf = (r: Renderer, id: string) => r.scene.findByProps({ name: `box:${id}` }).findAllByProps({ name: 'outline' })
    type Renderer = Awaited<ReturnType<typeof ReactThreeTestRenderer.create>>

    it('a bright box: a lighter tint than its destination colour and an outline, at full opacity; the rest unchanged', async () => {
      const plain = await ReactThreeTestRenderer.create(<HoldScene {...props} dimOthers={false} highlight={{}} />)
      const r = await ReactThreeTestRenderer.create(<HoldScene {...props} dimOthers={false} highlight={{}} bright={['a']} />)
      expect(materialOf(r, 'a').color.getHexString()).toBe(brightFill(boxFill(locationColor('seraphim'))).slice(1))
      expect(materialOf(r, 'a').opacity).toBe(1)
      expect(outlineOf(r, 'a')).toHaveLength(1)
      expect(outlineOf(plain, 'a')).toHaveLength(0)
      expect(materialOf(r, 'b').color.getHexString()).toBe(materialOf(plain, 'b').color.getHexString())
      expect(materialOf(r, 'b').opacity).toBe(materialOf(plain, 'b').opacity)
    })

    const isXray = (r: Renderer, id: string): boolean => {
      const material = materialOf(r, id) as unknown as { type: string; opacity: number }
      return material.type === 'MeshBasicMaterial' && material.opacity === 0.06
    }

    it('x-ray: with a pin, every other box is a 6 % fill in its own colour with 45 % edges in that colour, no marks, no seams; it stays drawn', async () => {
      setLocationColors({ seraphim: 3, tressler: 5 })
      html.children = []
      const r = await ReactThreeTestRenderer.create(
        <HoldScene
          {...props}
          placements={[place('a', 0), place('b', 2), { ...place('c', 0), z: 2 }]}
          boxes={[box('a', 'seraphim'), box('b', 'tressler'), box('c', null)]}
          highlight={{ a: '1', b: '2' }}
          bright={['a']}
          fadeOthers
        />
      )
      const b = materialOf(r, 'b') as unknown as { type: string; opacity: number; transparent: boolean; depthWrite: boolean; color: { getHexString: () => string } }
      expect(b.type).toBe('MeshBasicMaterial')
      expect(b.opacity).toBe(0.06)
      expect(b.transparent).toBe(true)
      expect(b.depthWrite).toBe(false)
      expect('#' + b.color.getHexString()).toBe(boxFill(5))
      expect(outlineOf(r, 'b').map((n) => n.props.userData)).toEqual([{ color: boxFill(5), opacity: 0.45 }])
      expect(r.scene.findByProps({ name: 'box:b' }).findAllByProps({ name: 'mark-label' })).toHaveLength(0)
      expect(r.scene.findByProps({ name: 'box:b' }).findAllByProps({ name: 'seams' })).toHaveLength(0)
      expect(r.scene.findAllByProps({ name: 'box:b' })).toHaveLength(1)
      // an unknown destination: its own steel edges, no amber outline
      expect(outlineOf(r, 'c').map((n) => n.props.userData)).toEqual([{ color: boxFill(null), opacity: 0.45 }])
      // no badge on an x-ray box, whatever the stop says
      const badges = html.children
        .filter((c) => (c as { props?: { className?: string } })?.props?.className === 'hold-badge')
        .map((c) => (c as { props: { children: unknown } }).props.children)
      expect(badges).toEqual(['1'])
      // the isolated box keeps today's bright look: lighter tint, bone outline, its marks
      expect(materialOf(r, 'a').opacity).toBe(1)
      expect(materialOf(r, 'a').color.getHexString()).toBe(brightFill(boxFill(3)).slice(1))
      expect(outlineOf(r, 'a').map((n) => (n.props.userData as { color: string }).color)).toEqual(['#dce0d8'])
      expect(r.scene.findByProps({ name: 'box:a' }).findAllByProps({ name: 'mark-label' })).toHaveLength(5)
    })

    it('an x-ray box is not a pick target: a ray through it reaches the isolated box behind; the box being moved is never x-ray', async () => {
      // b stands on a: a ray straight down meets b first
      const stacked = [place('a', 0), { ...place('b', 0), y: 1 }]
      const r = await ReactThreeTestRenderer.create(<HoldScene {...props} placements={stacked} bright={['a']} fadeOthers onMoveBox={() => {}} />)
      const scene = r.scene.instance as unknown as Object3D
      scene.updateMatrixWorld(true)
      const boxesHit = new Raycaster(new Vector3(-1, 10, -3), new Vector3(0, -1, 0))
        .intersectObject(scene, true)
        .map((i) => i.object.name)
        .filter((n) => n.startsWith('box:'))
      expect(boxesHit[0]).toBe('box:a')
      expect(boxesHit).not.toContain('box:b')
      expect(isXray(r, 'b')).toBe(true)
      // a box being moved shows at full strength, whatever is pinned meanwhile
      const moving = await ReactThreeTestRenderer.create(<HoldScene {...props} placements={stacked} onMoveBox={() => {}} />)
      await moving.fireEvent(moving.scene.findByProps({ name: 'box:b' }), 'pointerDown', { stopPropagation: () => {} })
      expect(moving.scene.findAllByProps({ name: 'drag-plane:b1' })).toHaveLength(1)
      await moving.update(<HoldScene {...props} placements={stacked} bright={['a']} fadeOthers onMoveBox={() => {}} />)
      expect(isXray(moving, 'b')).toBe(false)
      expect(materialOf(moving, 'b').opacity).toBe(1)
    })

    it('the hover alone (bright without a pin) x-rays nothing', async () => {
      const r = await ReactThreeTestRenderer.create(<HoldScene {...props} bright={['a']} />)
      expect(isXray(r, 'b')).toBe(false)
      expect(r.scene.findByProps({ name: 'box:b' }).findAllByProps({ name: 'mark-label' })).toHaveLength(5)
      expect(r.scene.findByProps({ name: 'box:b' }).findAllByProps({ name: 'seams' })).toHaveLength(1)
    })
  })

  it('outlines the selected box in cyan and never dims it', async () => {
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} selected="b" />)
    const box = r.scene.findByProps({ name: 'box:b' })
    expect((box.instance as unknown as { material: { opacity: number } }).material.opacity).toBe(1)
    const outlines = box.findAllByProps({ name: 'outline' }).map((n) => (n.props.userData as { color: string }).color)
    expect(outlines).toEqual(['#4fd1d9'])
  })

  it('shows no drag plane while idle', async () => {
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} onMoveBox={() => {}} />)
    expect(r.scene.findAllByProps({ name: 'drag-plane:b1' })).toHaveLength(0)
    expect(r.scene.findAllByProps({ name: 'ghost' })).toHaveLength(0)
  })

  it('starts a drag on pointer-down when onMoveBox is given, and not otherwise', async () => {
    const down = { stopPropagation: () => {} }
    const live = await ReactThreeTestRenderer.create(<HoldScene {...props} onMoveBox={() => {}} />)
    await live.fireEvent(live.scene.findByProps({ name: 'box:a' }), 'pointerDown', down)
    expect(live.scene.findAllByProps({ name: 'drag-plane:b1' })).toHaveLength(1)
    // the held box stays drawn where it was until a ghost over a bay stands in for it (Polish 3: it never vanishes)
    expect(live.scene.findAllByProps({ name: 'box:a' })).toHaveLength(1)
    expect(live.scene.findAllByProps({ name: 'ghost' })).toHaveLength(0)
    const still = await ReactThreeTestRenderer.create(<HoldScene {...props} />)
    await still.fireEvent(still.scene.findByProps({ name: 'box:a' }), 'pointerDown', down)
    expect(still.scene.findAllByProps({ name: 'drag-plane:b1' })).toHaveLength(0)
  })

  it('gives every loadable bay a drag plane and none to a reference-only bay', async () => {
    const two: ShipHold = {
      ...hold,
      bays: [bay, { ...bay, id: 'b2', x: 6 }, { ...bay, id: 'ref', x: 12, autoLoad: false }]
    }
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} hold={two} onMoveBox={() => {}} />)
    await r.fireEvent(r.scene.findByProps({ name: 'box:a' }), 'pointerDown', { stopPropagation: () => {} })
    expect(r.scene.findAllByProps({ name: 'drag-plane:b1' })).toHaveLength(1)
    expect(r.scene.findAllByProps({ name: 'drag-plane:b2' })).toHaveLength(1)
    expect(r.scene.findAllByProps({ name: 'drag-plane:ref' })).toHaveLength(0)
  })

  it('draws boxes off the grid on a red-outlined OFF-GRID pad beside the bays, never draggable', async () => {
    const off = (boxId: string, slot: number): BoxPlacement => ({ boxId, bayId: 'offgrid', x: slot, y: 0, z: 0, w: 2, l: 4, h: 2, rotated: false })
    const offGrid = [off('z', 0), off('y', 1)]
    const r = await ReactThreeTestRenderer.create(
      <HoldScene {...props} boxes={[...props.boxes, box('z', 'seraphim'), box('y', null)]} offGrid={offGrid} onMoveBox={() => {}} />
    )
    const padGroup = r.scene.findByProps({ name: 'offgrid-pad' })
    const outline = padGroup.findByProps({ name: 'offgrid-outline' }).instance as unknown as { material: { color: { getHexString: () => string } } }
    expect(outline.material.color.getHexString()).toBe('e5484d')
    expect(padGroup.findAllByProps({ name: 'box:z' })).toHaveLength(1)
    expect(padGroup.findAllByProps({ name: 'box:y' })).toHaveLength(1)
    // beside the bay, not in it: the pad's centre is right of every bay
    const [bayGroup, pad] = [r.scene.findByProps({ name: 'bay:b1' }), padGroup].map((n) => (n.instance as unknown as { position: Vector3 }).position)
    expect(pad!.x).toBeGreaterThan(bayGroup!.x + bay.w / 2)
    await r.fireEvent(padGroup.findByProps({ name: 'box:z' }), 'pointerDown', { stopPropagation: () => {} })
    expect(r.scene.findAllByProps({ name: 'drag-plane:b1' })).toHaveLength(0)
  })

  it('pins every HTML label (ruler, exit, badges, the pad) to the one element it is given, for its whole life', async () => {
    // drei's Html otherwise attaches to `events.connected || canvas parent`, which changes once the canvas
    // connects its events: a re-rendered label then re-creates its React root on the same element and the
    // old root's pending unmount throws NotFoundError (removeChild) in the app's tree (seen with off-grid)
    const target = { current: document.createElement('div') }
    const off: BoxPlacement = { boxId: 'z', bayId: 'offgrid', x: 0, y: 0, z: 0, w: 2, l: 4, h: 2, rotated: false }
    html.portals = []
    const r = await ReactThreeTestRenderer.create(
      <HoldScene {...props} boxes={[...props.boxes, box('z', 'seraphim')]} highlight={{ a: 'A', z: 'B' }} offGrid={[off]} htmlTarget={target} />
    )
    // ruler labels, two badges, OFF-GRID
    expect(html.portals.length).toBeGreaterThanOrEqual(4)
    expect(html.portals.every((p) => p === target)).toBe(true)
    // a box moves from the bay to the pad and back; the pad comes and goes; nothing throws
    html.portals = []
    await r.update(<HoldScene {...props} placements={[place('b', 2)]} boxes={[...props.boxes, box('z', 'seraphim')]} highlight={{ a: 'A' }} offGrid={[{ ...off, boxId: 'a' }, off]} htmlTarget={target} />)
    await r.update(<HoldScene {...props} highlight={{ a: 'A' }} offGrid={[]} htmlTarget={target} />)
    expect(html.portals.every((p) => p === target)).toBe(true)
    await r.unmount()
  })

  it('draws no letter badge on any pad: no HTML label beyond the ruler, the badges of boxes in play and the OFF-GRID pad', async () => {
    const count = async (extra: object): Promise<number> => {
      html.children = []
      await ReactThreeTestRenderer.create(<HoldScene {...props} {...extra} />)
      return html.children.length
    }
    const before = await count({})
    // the removed `pads` prop (a source of letters) must change nothing any more
    const withPads = await count({ pads: { letters: new Map([['seraphim', 'A']]), nameOf: (id: string) => id, highlight: 'seraphim' } })
    expect(withPads).toBe(before)
  })

  it('draws no pad without boxes off the grid', async () => {
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} offGrid={[]} />)
    expect(r.scene.findAllByProps({ name: 'offgrid-pad' })).toHaveLength(0)
  })

  describe('ending a drag', () => {
    const grab = { stopPropagation: () => {} }
    // a ray straight down through world (x, z); the unanchored lone bay sits at the origin, so bay-local = point + (2, 2, 4)
    const over = (x: number, z: number) => ({ stopPropagation: () => {}, ray: down(x, z) })
    const release = (r: Awaited<ReturnType<typeof ReactThreeTestRenderer.create>>, type = 'pointerup') =>
      ReactThreeTestRenderer.act(async () => {
        window.dispatchEvent(new Event(type))
      })

    async function start(onMoveBox: (p: BoxPlacement) => void) {
      const r = await ReactThreeTestRenderer.create(<HoldScene {...props} onMoveBox={onMoveBox} />)
      await r.fireEvent(r.scene.findByProps({ name: 'box:a' }), 'pointerDown', grab)
      return r
    }

    it('commits a legal ghost on release', async () => {
      const moved: BoxPlacement[] = []
      const r = await start((p) => moved.push(p))
      await r.fireEvent(r.scene.findByProps({ name: 'drag-plane:b1' }), 'pointerMove', over(-1, -3))
      expect(r.scene.findAllByProps({ name: 'ghost' })).toHaveLength(1)
      await release(r)
      expect(moved).toHaveLength(1)
      expect(moved[0]).toMatchObject({ boxId: 'a', bayId: 'b1', x: 0, z: 0 })
    })

    it('commits nothing when the pointer left every bay before release', async () => {
      const moved: BoxPlacement[] = []
      const r = await start((p) => moved.push(p))
      await r.fireEvent(r.scene.findByProps({ name: 'drag-plane:b1' }), 'pointerMove', over(-1, -3))
      await r.fireEvent(r.scene.findByProps({ name: 'drag-catchall' }), 'pointerMove', { stopPropagation: () => {} })
      expect(r.scene.findAllByProps({ name: 'ghost' })).toHaveLength(0)
      await release(r)
      expect(moved).toEqual([])
      expect(r.scene.findAllByProps({ name: 'drag-catchall' })).toHaveLength(0)
    })

    it('Escape and pointer-cancel abandon the drag without committing', async () => {
      for (const end of ['escape', 'pointercancel']) {
        const moved: BoxPlacement[] = []
        const r = await start((p) => moved.push(p))
        await r.fireEvent(r.scene.findByProps({ name: 'drag-plane:b1' }), 'pointerMove', over(-1, -3))
        // a move under way claims the Esc: the BCA menu leaves it alone
        expect(document.querySelector('[data-esc-claim]'), end).not.toBeNull()
        await ReactThreeTestRenderer.act(async () => {
          window.dispatchEvent(end === 'escape' ? new KeyboardEvent('keydown', { key: 'Escape' }) : new Event('pointercancel'))
        })
        await release(r)
        expect(document.querySelector('[data-esc-claim]'), end).toBeNull()
        expect(moved, end).toEqual([])
        expect(r.scene.findAllByProps({ name: 'box:a' }), end).toHaveLength(1)
      }
    })
  })
})

describe('moving boxes (Polish 1 §9)', () => {
  type Renderer = Awaited<ReturnType<typeof ReactThreeTestRenderer.create>>
  // a ray straight down through world (x, z); the unanchored lone bay sits at the origin, so bay-local = point + (2, 2, 4)
  const mouse = (x = 0, z = 0) => ({ stopPropagation: () => {}, pointerType: 'mouse', clientX: 0, clientY: 0, ray: down(x, z) })
  const finger = (cx: number, x = 0, z = 0) => ({ stopPropagation: () => {}, pointerType: 'touch', clientX: cx, clientY: 0, ray: down(x, z) })
  const ghostColor = (r: Renderer): string =>
    (r.scene.findByProps({ name: 'ghost' }).instance as unknown as { material: { color: { getHexString: () => string } } }).material.color.getHexString()
  const release = () =>
    ReactThreeTestRenderer.act(async () => {
      window.dispatchEvent(new Event('pointerup'))
    })
  /** a tap: down and up at the same screen point */
  const tap = async (r: Renderer, name: string, x = 0, z = 0) => {
    const el = r.scene.findByProps({ name })
    await r.fireEvent(el, 'pointerDown', finger(100, x, z))
    await r.fireEvent(el, 'pointerUp', finger(102, x, z))
  }
  // a bay one cell high: nothing stacks
  const low: ShipHold = { ...hold, bays: [{ ...bay, h: 1 }] }

  it('only the boxes listed in movable can be picked up', async () => {
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} onMoveBox={() => {}} movable={['b']} />)
    expect(r.scene.findByProps({ name: 'box:a' }).props.onPointerDown).toBeUndefined()
    await r.fireEvent(r.scene.findByProps({ name: 'box:b' }), 'pointerDown', mouse())
    expect(r.scene.findAllByProps({ name: 'drag-plane:b1' })).toHaveLength(1)
  })

  it('mouse: a legal spot shows a cyan ghost; an illegal one a red ghost, and releasing there leaves the box where it was', async () => {
    const moved: BoxPlacement[] = []
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} hold={low} onMoveBox={(p) => moved.push(p)} />)
    await r.fireEvent(r.scene.findByProps({ name: 'box:a' }), 'pointerDown', mouse())
    await r.fireEvent(r.scene.findByProps({ name: 'drag-plane:b1' }), 'pointerMove', mouse(-1, 1))
    expect(ghostColor(r)).toBe('4fd1d9')
    // onto box b: no room above it
    await r.fireEvent(r.scene.findByProps({ name: 'drag-plane:b1' }), 'pointerMove', mouse(1, -3))
    expect(ghostColor(r)).toBe('e5484d')
    await release()
    expect(moved).toEqual([])
    expect(r.scene.findAllByProps({ name: 'box:a' })).toHaveLength(1)
    expect(r.scene.findAllByProps({ name: 'ghost' })).toHaveLength(0)
  })

  it('with stays, a box rests only on carriers that stay aboard at least as long as it does', async () => {
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} onMoveBox={() => {}} stays={{ a: 2, b: 1 }} />)
    await r.fireEvent(r.scene.findByProps({ name: 'box:a' }), 'pointerDown', mouse())
    await r.fireEvent(r.scene.findByProps({ name: 'drag-plane:b1' }), 'pointerMove', mouse(1, -3))
    // b leaves first: it cannot carry a
    expect(ghostColor(r)).toBe('e5484d')
    const ok = await ReactThreeTestRenderer.create(<HoldScene {...props} onMoveBox={() => {}} stays={{ a: 1, b: 2 }} />)
    await ok.fireEvent(ok.scene.findByProps({ name: 'box:a' }), 'pointerDown', mouse())
    await ok.fireEvent(ok.scene.findByProps({ name: 'drag-plane:b1' }), 'pointerMove', mouse(1, -3))
    expect(ghostColor(ok)).toBe('4fd1d9')
  })

  describe('touch: tap a box, then its new spot', () => {
    it('a tap selects the box (cyan outline, still in place, view controls untouched); a tap on a legal spot moves it there', async () => {
      const moved: BoxPlacement[] = []
      const dragging: boolean[] = []
      const r = await ReactThreeTestRenderer.create(<HoldScene {...props} onMoveBox={(p) => moved.push(p)} onDragChange={(d) => dragging.push(d)} />)
      await tap(r, 'box:a')
      expect(r.scene.findAllByProps({ name: 'box:a' })).toHaveLength(1)
      const outline = r.scene.findByProps({ name: 'box:a' }).findAllByProps({ name: 'outline' }).map((n) => (n.props.userData as { color: string }).color)
      expect(outline).toEqual(['#4fd1d9'])
      expect(r.scene.findAllByProps({ name: 'drag-plane:b1' })).toHaveLength(1)
      expect(dragging).toEqual([])
      await tap(r, 'drag-plane:b1', -1, 1)
      expect(moved).toHaveLength(1)
      expect(moved[0]).toMatchObject({ boxId: 'a', bayId: 'b1', x: 0, z: 4 })
      expect(r.scene.findAllByProps({ name: 'drag-plane:b1' })).toHaveLength(0)
    })

    it('a tap on an illegal spot shows the red ghost and keeps the box selected', async () => {
      const moved: BoxPlacement[] = []
      const r = await ReactThreeTestRenderer.create(<HoldScene {...props} hold={low} onMoveBox={(p) => moved.push(p)} />)
      await tap(r, 'box:a')
      await tap(r, 'drag-plane:b1', 1, -3)
      expect(moved).toEqual([])
      expect(ghostColor(r)).toBe('e5484d')
      expect(r.scene.findAllByProps({ name: 'drag-plane:b1' })).toHaveLength(1)
    })

    it('tapping the box again, or empty space, cancels', async () => {
      for (const target of ['box:a', 'drag-catchall']) {
        const moved: BoxPlacement[] = []
        const r = await ReactThreeTestRenderer.create(<HoldScene {...props} onMoveBox={(p) => moved.push(p)} />)
        await tap(r, 'box:a')
        // empty space: a ray that passes beside the hold
        if (target === 'drag-catchall') await tap(r, target, 50, 50)
        else await tap(r, target)
        expect(moved, target).toEqual([])
        expect(r.scene.findAllByProps({ name: 'drag-plane:b1' }), target).toHaveLength(0)
      }
    })

    it('a finger that moves turns the view: it selects nothing', async () => {
      const r = await ReactThreeTestRenderer.create(<HoldScene {...props} onMoveBox={() => {}} />)
      const box = r.scene.findByProps({ name: 'box:a' })
      await r.fireEvent(box, 'pointerDown', finger(100))
      await r.fireEvent(box, 'pointerUp', finger(160))
      expect(r.scene.findAllByProps({ name: 'drag-plane:b1' })).toHaveLength(0)
    })

    const outlineOf = (r: Renderer, id: string): string[] =>
      r.scene.findByProps({ name: `box:${id}` }).findAllByProps({ name: 'outline' }).map((n) => (n.props.userData as { color: string }).color)

    it('with a box selected, tapping another box stacks it there when that spot is legal (the tapped top, not the plane behind it)', async () => {
      const moved: BoxPlacement[] = []
      const r = await ReactThreeTestRenderer.create(<HoldScene {...props} onMoveBox={(p) => moved.push(p)} />)
      await tap(r, 'box:a')
      // a tap on b's top face (b spans world x 0..2, z -4..-2, top at y -1): the ray meets it before the floor
      const top = finger(100, 1, -3)
      const b = r.scene.findByProps({ name: 'box:b' })
      await r.fireEvent(b, 'pointerDown', top)
      await r.fireEvent(b, 'pointerUp', { ...top, clientX: 101 })
      expect(moved).toEqual([expect.objectContaining({ boxId: 'a', x: 2, y: 1, z: 0 })])
    })

    it('with a box selected, tapping another box where the selected one cannot go selects the tapped box instead', async () => {
      const moved: BoxPlacement[] = []
      const r = await ReactThreeTestRenderer.create(<HoldScene {...props} hold={low} onMoveBox={(p) => moved.push(p)} />)
      await tap(r, 'box:a')
      const top = finger(100, 1, -3)
      const b = r.scene.findByProps({ name: 'box:b' })
      await r.fireEvent(b, 'pointerDown', top)
      await r.fireEvent(b, 'pointerUp', top)
      expect(moved).toEqual([])
      expect(outlineOf(r, 'b')).toEqual(['#4fd1d9'])
      expect(outlineOf(r, 'a')).not.toContain('#4fd1d9')
      expect(r.scene.findAllByProps({ name: 'ghost' })).toHaveLength(0)
    })

    it('a release whose press was not on the hold (a pan that started off the boxes) selects nothing', async () => {
      const r = await ReactThreeTestRenderer.create(<HoldScene {...props} onMoveBox={() => {}} />)
      await tap(r, 'box:a')
      await tap(r, 'box:a')
      expect(r.scene.findAllByProps({ name: 'drag-plane:b1' })).toHaveLength(0)
      // the finger comes up on box a, near the earlier tap, with no press of its own
      await r.fireEvent(r.scene.findByProps({ name: 'box:a' }), 'pointerUp', finger(101))
      expect(r.scene.findAllByProps({ name: 'drag-plane:b1' })).toHaveLength(0)
    })
  })

  describe('a box carrying another cannot be moved out from under it', () => {
    // c (4 SCU) rests on a
    const stacked = {
      ...props,
      placements: [place('a', 0), place('b', 2), { ...place('c', 0), y: 1 }],
      boxes: [...props.boxes, box('c', 'seraphim')]
    }

    it('mouse: every spot is red, the release commits nothing, and the note says to move the top box first', async () => {
      const moved: BoxPlacement[] = []
      const notes: (string | null)[] = []
      const r = await ReactThreeTestRenderer.create(<HoldScene {...stacked} onMoveBox={(p) => moved.push(p)} onNote={(n) => notes.push(n)} />)
      await r.fireEvent(r.scene.findByProps({ name: 'box:a' }), 'pointerDown', mouse())
      // a free floor spot that would be legal for a box carrying nothing
      await r.fireEvent(r.scene.findByProps({ name: 'drag-plane:b1' }), 'pointerMove', mouse(-1, 1))
      expect(ghostColor(r)).toBe('e5484d')
      expect(notes).toEqual([CARRIER_NOTE])
      await release()
      expect(moved).toEqual([])
      expect(notes).toEqual([CARRIER_NOTE, null])
      // the box on top moves freely
      await r.fireEvent(r.scene.findByProps({ name: 'box:c' }), 'pointerDown', mouse())
      await r.fireEvent(r.scene.findByProps({ name: 'drag-plane:b1' }), 'pointerMove', mouse(-1, 1))
      expect(ghostColor(r)).toBe('4fd1d9')
    })

    it('touch: a tap on a free spot shows the red ghost and moves nothing', async () => {
      const moved: BoxPlacement[] = []
      const r = await ReactThreeTestRenderer.create(<HoldScene {...stacked} onMoveBox={(p) => moved.push(p)} />)
      await tap(r, 'box:a')
      await tap(r, 'drag-plane:b1', -1, 1)
      expect(moved).toEqual([])
      expect(ghostColor(r)).toBe('e5484d')
    })
  })
})

describe('picking a box for x-ray (§5)', () => {
  type Renderer = Awaited<ReturnType<typeof ReactThreeTestRenderer.create>>
  type Missed = { current: ((e: MouseEvent) => void) | null }
  type Chip = { current: ((destId: string | null) => void) | null }
  const mouse = (cx: number, x = 0, z = 0) => ({ stopPropagation: () => {}, pointerType: 'mouse', clientX: cx, clientY: 0, ray: down(x, z) })
  const finger = (cx: number, x = 0, z = 0) => ({ stopPropagation: () => {}, pointerType: 'touch', clientX: cx, clientY: 0, ray: down(x, z) })
  /** a release anywhere: a mouse drag ends on the window's pointer-up */
  const releaseAt = (cx: number) =>
    ReactThreeTestRenderer.act(async () => {
      window.dispatchEvent(new MouseEvent('pointerup', { clientX: cx }))
    })
  /** a press and release at nearly the same point on one target */
  const tapOn = async (r: Renderer, name: string, kind: 'touch' | 'mouse' = 'touch', x = 0, z = 0) => {
    const el = r.scene.findByProps({ name })
    const at = kind === 'touch' ? finger : mouse
    await r.fireEvent(el, 'pointerDown', at(100, x, z))
    await r.fireEvent(el, 'pointerUp', at(102, x, z))
  }
  /** a press on the canvas that hits nothing, then the canvas's onPointerMissed for its click at `upX` */
  const missAt = async (missed: Missed, downX: number, upX: number) => {
    await ReactThreeTestRenderer.act(async () => {
      window.dispatchEvent(new MouseEvent('pointerdown', { clientX: downX }))
      window.dispatchEvent(new MouseEvent('pointerup', { clientX: upX }))
      missed.current?.(new MouseEvent('click', { clientX: upX }))
    })
  }

  it('mouse: a click on a movable box picks it and moves nothing; a drag does not pick', async () => {
    const picks: (string | null)[] = []
    const moved: BoxPlacement[] = []
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} onMoveBox={(p) => moved.push(p)} onPickBox={(id) => picks.push(id)} />)
    await r.fireEvent(r.scene.findByProps({ name: 'box:a' }), 'pointerDown', mouse(100))
    await r.fireEvent(r.scene.findByProps({ name: 'box:a' }), 'pointerUp', mouse(103))
    await releaseAt(103)
    expect(picks).toEqual(['a'])
    expect(moved).toEqual([])
    expect(r.scene.findAllByProps({ name: 'drag-plane:b1' })).toHaveLength(0)
    // a hand that shakes draws the ghost on the box's own spot: still a click
    await r.fireEvent(r.scene.findByProps({ name: 'box:a' }), 'pointerDown', mouse(100))
    await r.fireEvent(r.scene.findByProps({ name: 'drag-plane:b1' }), 'pointerMove', mouse(101, -1, -3))
    await releaseAt(101)
    expect(picks).toEqual(['a', 'a'])
    expect(moved).toEqual([])
    // a drag to another spot moves the box and picks nothing
    await r.fireEvent(r.scene.findByProps({ name: 'box:a' }), 'pointerDown', mouse(100))
    await r.fireEvent(r.scene.findByProps({ name: 'drag-plane:b1' }), 'pointerMove', mouse(300, -1, 1))
    await releaseAt(300)
    expect(picks).toEqual(['a', 'a'])
    expect(moved).toEqual([expect.objectContaining({ boxId: 'a', z: 4 })])
  })

  it('a tap on a box that cannot move picks it (preview: no onMoveBox)', async () => {
    const picks: (string | null)[] = []
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} onPickBox={(id) => picks.push(id)} />)
    await tapOn(r, 'box:a', 'mouse')
    await tapOn(r, 'box:b', 'touch')
    expect(picks).toEqual(['a', 'b'])
    expect(r.scene.findAllByProps({ name: 'drag-plane:b1' })).toHaveLength(0)
    // AFTER LOADING outside movable: the same
    const after = await ReactThreeTestRenderer.create(<HoldScene {...props} onMoveBox={() => {}} movable={['b']} onPickBox={(id) => picks.push(id)} />)
    await tapOn(after, 'box:a', 'touch')
    expect(picks).toEqual(['a', 'b', 'a'])
    expect(after.scene.findAllByProps({ name: 'drag-plane:b1' })).toHaveLength(0)
    // a finger that moves turns the view: no pick
    const box = r.scene.findByProps({ name: 'box:a' })
    await r.fireEvent(box, 'pointerDown', finger(100))
    await r.fireEvent(box, 'pointerUp', finger(160))
    expect(picks).toEqual(['a', 'b', 'a'])
  })

  /**
   * The screen's side, as Task 21 wires it: a picked box toggles the pin on its destination (LCC-R18), null unpins;
   * the pinned destination's boxes are bright and the rest x-ray.
   */
  function Screen({ boxes, missed, moved, picks, chip }: { boxes: HoldBox[]; missed?: Missed; moved: BoxPlacement[]; picks: (string | null)[]; chip?: Chip }) {
    const [pin, setPin] = useState<string | null>(null)
    // a destination chip pins or unpins from outside the canvas
    if (chip) chip.current = setPin
    const destOf = (id: string): string => boxes.find((b) => b.id === id)?.destId ?? ''
    return (
      <HoldScene
        {...props}
        boxes={boxes}
        bright={pin === null ? [] : boxes.filter((b) => (b.destId ?? '') === pin).map((b) => b.id)}
        fadeOthers={pin !== null}
        onMoveBox={(p) => moved.push(p)}
        onPickBox={(id) => {
          picks.push(id)
          setPin((now) => (id === null ? null : now === destOf(id) ? null : destOf(id)))
        }}
        pointerMissed={missed}
      />
    )
  }
  const planes = (r: Renderer): number => r.scene.findAllByProps({ name: 'drag-plane:b1' }).length

  it('touch (LCC-R25): the first tap on a box only isolates it; a tap on an empty spot then clears it and moves nothing', async () => {
    const picks: (string | null)[] = []
    const moved: BoxPlacement[] = []
    const missed: Missed = { current: null }
    const r = await ReactThreeTestRenderer.create(<Screen boxes={props.boxes} missed={missed} moved={moved} picks={picks} />)
    await tapOn(r, 'box:a')
    expect(picks).toEqual(['a'])
    // isolated, not selected: no move plane, no cyan outline
    expect(planes(r)).toBe(0)
    expect(r.scene.findByProps({ name: 'box:a' }).findAllByProps({ name: 'outline' }).map((n) => (n.props.userData as { color: string }).color)).not.toContain('#4fd1d9')
    // a tap on the empty bay floor: with no move under way the floor takes no pointer, the canvas reports a miss
    await missAt(missed, 100, 102)
    expect(picks).toEqual(['a', null])
    expect(moved).toEqual([])
    expect(planes(r)).toBe(0)
  })

  it('touch (LCC-R25): a second tap on the isolated box selects it for a move; a target tap moves it; the selected box again cancels the move and keeps the isolate', async () => {
    const picks: (string | null)[] = []
    const moved: BoxPlacement[] = []
    const r = await ReactThreeTestRenderer.create(<Screen boxes={props.boxes} moved={moved} picks={picks} />)
    await tapOn(r, 'box:a')
    await tapOn(r, 'box:a')
    expect(picks).toEqual(['a'])
    expect(planes(r)).toBe(1)
    // the selected box again: the move is cancelled, the isolate stays (no pick)
    await tapOn(r, 'box:a')
    expect(planes(r)).toBe(0)
    expect(picks).toEqual(['a'])
    expect(r.scene.findByProps({ name: 'box:a' }).findAllByProps({ name: 'outline' }).map((n) => (n.props.userData as { color: string }).color)).toEqual(['#dce0d8'])
    // a cancel starts over: one tap only picks (the screen lets go), then two taps select, a floor spot moves it
    await tapOn(r, 'box:a')
    expect(planes(r)).toBe(0)
    expect(picks).toEqual(['a', 'a'])
    await tapOn(r, 'box:a')
    await tapOn(r, 'box:a')
    expect(planes(r)).toBe(1)
    await tapOn(r, 'drag-plane:b1', 'touch', -1, 1)
    expect(moved).toEqual([expect.objectContaining({ boxId: 'a', x: 0, z: 4 })])
    expect(picks).toEqual(['a', 'a', 'a'])
    expect(planes(r)).toBe(0)
  })

  it('touch: after a tap move ends, one tap on the moved box only picks it; an empty-floor tap then moves nothing', async () => {
    const picks: (string | null)[] = []
    const moved: BoxPlacement[] = []
    const missed: Missed = { current: null }
    const r = await ReactThreeTestRenderer.create(<Screen boxes={props.boxes} missed={missed} moved={moved} picks={picks} />)
    await tapOn(r, 'box:a')
    await tapOn(r, 'box:a')
    await tapOn(r, 'drag-plane:b1', 'touch', -1, 1)
    expect(moved).toHaveLength(1)
    // a's destination is still isolated
    expect(r.scene.findByProps({ name: 'box:a' }).findAllByProps({ name: 'outline' }).map((n) => (n.props.userData as { color: string }).color)).toEqual(['#dce0d8'])
    await tapOn(r, 'box:a')
    expect(planes(r)).toBe(0)
    expect(picks).toEqual(['a', 'a'])
    await missAt(missed, 100, 102)
    expect(moved).toHaveLength(1)
  })

  it('touch: a chip that unpins and re-pins the group in between makes the next tap a first tap', async () => {
    const picks: (string | null)[] = []
    const moved: BoxPlacement[] = []
    const chip: Chip = { current: null }
    const r = await ReactThreeTestRenderer.create(<Screen boxes={props.boxes} moved={moved} picks={picks} chip={chip} />)
    await tapOn(r, 'box:a')
    await ReactThreeTestRenderer.act(async () => chip.current?.(null))
    await ReactThreeTestRenderer.act(async () => chip.current?.('seraphim'))
    await tapOn(r, 'box:a')
    expect(planes(r)).toBe(0)
    expect(moved).toEqual([])
  })

  it('touch: a box that cannot move, tapped again while isolated, is picked again (the screen lets go)', async () => {
    const picks: (string | null)[] = []
    // preview (no onMoveBox), a's destination already pinned
    const preview = await ReactThreeTestRenderer.create(<HoldScene {...props} bright={['a']} fadeOthers onPickBox={(id) => picks.push(id)} />)
    await tapOn(preview, 'box:a')
    expect(picks).toEqual(['a'])
    expect(planes(preview)).toBe(0)
  })

  it('touch: with a box selected, a tap on another box where it fits stacks it and picks nothing', async () => {
    const picks: (string | null)[] = []
    const moved: BoxPlacement[] = []
    // a and b go to one destination: one isolate holds both
    const one = [box('a', 'seraphim'), box('b', 'seraphim')]
    const r = await ReactThreeTestRenderer.create(<Screen boxes={one} moved={moved} picks={picks} />)
    await tapOn(r, 'box:a')
    await tapOn(r, 'box:a')
    await tapOn(r, 'box:b', 'touch', 1, -3)
    expect(moved).toEqual([expect.objectContaining({ boxId: 'a', x: 2, y: 1, z: 0 })])
    expect(picks).toEqual(['a'])
    // b is isolated with a, but its own first tap only picks it: no move selection
    await tapOn(r, 'box:b')
    expect(picks).toEqual(['a', 'b'])
    expect(planes(r)).toBe(0)
  })

  it('touch: a group isolated by a chip: one tap on its box only picks it; an empty-floor tap then moves nothing; the same box tapped twice is selected', async () => {
    const picks: (string | null)[] = []
    const moved: BoxPlacement[] = []
    const missed: Missed = { current: null }
    const one = [box('a', 'seraphim'), box('b', 'seraphim')]
    // the chip's pin stays whatever the boxes report: the canvas alone decides what a tap does
    const r = await ReactThreeTestRenderer.create(
      <HoldScene {...props} boxes={one} bright={['a', 'b']} fadeOthers onMoveBox={(p) => moved.push(p)} onPickBox={(id) => picks.push(id)} pointerMissed={missed} />
    )
    await tapOn(r, 'box:a')
    expect(picks).toEqual(['a'])
    expect(planes(r)).toBe(0)
    await missAt(missed, 100, 102)
    expect(picks).toEqual(['a', null])
    expect(moved).toEqual([])
    // the empty tap reset the first tap: a starts over
    await tapOn(r, 'box:a')
    expect(planes(r)).toBe(0)
    // a tap on another box of the group re-picks that one; it is no second tap for a
    await tapOn(r, 'box:b')
    await tapOn(r, 'box:a')
    expect(picks).toEqual(['a', null, 'a', 'b', 'a'])
    expect(planes(r)).toBe(0)
    await tapOn(r, 'box:a')
    expect(picks).toEqual(['a', null, 'a', 'b', 'a'])
    expect(planes(r)).toBe(1)
    expect(moved).toEqual([])
  })

  it("touch: the tap that picked a box isolates its group; the other group's boxes turn x-ray, and a tap on one still stacks there (LCC-R16, R23, R25)", async () => {
    setLocationColors({ seraphim: 3, tressler: 5 })
    const two = [box('a', 'seraphim'), box('b', 'tressler')]
    const moved: BoxPlacement[] = []
    const picks: (string | null)[] = []
    const r = await ReactThreeTestRenderer.create(<Screen boxes={two} moved={moved} picks={picks} />)
    await tapOn(r, 'box:a')
    expect(picks).toEqual(['a'])
    // the screen pins a's destination: b turns x-ray and takes no pointer
    const b = r.scene.findByProps({ name: 'box:b' })
    expect((b.instance as unknown as { material: { opacity: number } }).material.opacity).toBe(0.06)
    expect(b.props.onPointerUp).toBeUndefined()
    // the second tap selects a for a move
    await tapOn(r, 'box:a')
    expect(planes(r)).toBe(1)
    // the finger on b's top: the ray passes through the x-ray box to the bay's move plane first
    const root = r.scene.instance as unknown as Object3D
    root.updateMatrixWorld(true)
    const first = new Raycaster(new Vector3(1, 50, -3), new Vector3(0, -1, 0))
      .intersectObject(root, true)
      .map((i) => i.object.name)
      .find((n) => n.startsWith('box:') || n.startsWith('drag-'))
    expect(first).toBe('drag-plane:b1')
    // and the move still lands on b's top, the x-ray box counting as cargo
    await tapOn(r, 'drag-plane:b1', 'touch', 1, -3)
    expect(moved).toEqual([expect.objectContaining({ boxId: 'a', x: 2, y: 1, z: 0 })])
    expect(picks).toEqual(['a'])
  })

  it('a tap off every box picks null; an orbit drag that ends off the boxes picks nothing; a right-click is no tap', async () => {
    const picks: (string | null)[] = []
    const moved: BoxPlacement[] = []
    const missed: Missed = { current: null }
    const r = await ReactThreeTestRenderer.create(<Screen boxes={props.boxes} missed={missed} moved={moved} picks={picks} />)
    await missAt(missed, 100, 104)
    expect(picks).toEqual([null])
    await missAt(missed, 100, 160)
    expect(picks).toEqual([null])
    await ReactThreeTestRenderer.act(async () => {
      window.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100 }))
      missed.current?.(new MouseEvent('contextmenu', { clientX: 100 }))
    })
    expect(picks).toEqual([null])
    // with a box selected by touch, a tap off every bay cancels the move and picks null, once
    await tapOn(r, 'box:a')
    await tapOn(r, 'box:a')
    expect(picks).toEqual([null, 'a'])
    expect(planes(r)).toBe(1)
    await ReactThreeTestRenderer.act(async () => {
      window.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100 }))
    })
    await tapOn(r, 'drag-catchall', 'touch', 50, 50)
    await ReactThreeTestRenderer.act(async () => {
      missed.current?.(new MouseEvent('click', { clientX: 102 }))
    })
    expect(picks).toEqual([null, 'a', null])
    expect(planes(r)).toBe(0)
    expect(moved).toEqual([])
  })


  it('a box on the OFF-GRID pad can be picked', async () => {
    const picks: (string | null)[] = []
    const off: BoxPlacement = { boxId: 'z', bayId: OFFGRID_BAY, x: 0, y: 0, z: 0, w: 2, l: 4, h: 2, rotated: false }
    const r = await ReactThreeTestRenderer.create(
      <HoldScene {...props} boxes={[...props.boxes, box('z', 'seraphim')]} offGrid={[off]} onMoveBox={() => {}} onPickBox={(id) => picks.push(id)} />
    )
    await tapOn(r, 'box:z', 'mouse')
    await tapOn(r, 'box:z', 'touch')
    expect(picks).toEqual(['z', 'z'])
    expect(r.scene.findAllByProps({ name: 'drag-plane:b1' })).toHaveLength(0)
  })

  it('without onPickBox nothing changes: a box that cannot move takes no pointer, and the canvas miss is not hooked', async () => {
    const missed: Missed = { current: null }
    const off: BoxPlacement = { boxId: 'z', bayId: OFFGRID_BAY, x: 0, y: 0, z: 0, w: 2, l: 4, h: 2, rotated: false }
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} boxes={[...props.boxes, box('z', 'seraphim')]} offGrid={[off]} pointerMissed={missed} />)
    for (const id of ['a', 'b', 'z']) {
      expect(r.scene.findByProps({ name: `box:${id}` }).props.onPointerDown, id).toBeUndefined()
      expect(r.scene.findByProps({ name: `box:${id}` }).props.onPointerUp, id).toBeUndefined()
    }
    expect(missed.current).toBeNull()
  })

  it('a label leaving the scene never frees the shared mark texture (a pin toggle x-rays and restores boxes)', async () => {
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} />)
    labels.disposed = 0
    // each label's own material is freed as it leaves (no leak), its shared map is not
    const freed = vi.spyOn(MeshBasicMaterial.prototype, 'dispose')
    await r.update(<HoldScene {...props} bright={['a']} fadeOthers />)
    await r.update(<HoldScene {...props} />)
    await r.unmount()
    expect(freed).toHaveBeenCalled()
    expect(labels.disposed).toBe(0)
    freed.mockRestore()
  })
})

describe('ship hologram (Polish 2 §3)', () => {
  type Renderer = Awaited<ReturnType<typeof ReactThreeTestRenderer.create>>
  // the lone bay placed off the origin and turned a quarter: its centre at (10, 3, -20) cells
  const placed = { b1: { position: [10, 3, -20] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number] } }
  const model = { scale: 1, rotation: [0, 0, 0] as [number, number, number], offset: [0, 0, 0] as [number, number, number] }
  const holo = (withHull = true) => ({ placed, hull: withHull ? prepareHull(new Mesh(new BoxGeometry(40, 10, 80))) : null, model })
  const positionOf = (r: Renderer, name: string): number[] => (r.scene.findByProps({ name }).instance as unknown as { position: Vector3 }).position.toArray()
  const sceneOf = (r: Renderer): Object3D => r.scene.instance as unknown as Object3D

  it('draws each grid, and the boxes inside it, at its calibrated placement', async () => {
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} holo={holo()} />)
    expect(positionOf(r, 'bay:b1')).toEqual([10, 3, -20])
    expect(positionOf(r, 'cargo:b1')).toEqual([10, 3, -20])
    expect(r.scene.findByProps({ name: 'cargo:b1' }).findAllByProps({ name: 'box:a' })).toHaveLength(1)
  })

  it('draws the hull behind the grids: the hologram material, drawn first, never a pick target', async () => {
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} holo={holo()} />)
    const group = r.scene.findByProps({ name: 'holo-hull' }).instance as unknown as Object3D
    // metres to cells
    expect(group.scale.x).toBeCloseTo(1 / 1.25)
    const meshes: Mesh[] = []
    group.traverse((o) => {
      if ((o as Mesh).isMesh) meshes.push(o as Mesh)
    })
    expect(meshes).toHaveLength(1)
    // front faces only: half the overdraw of a double-sided shell
    expect(meshes[0]!.material).toMatchObject({ transparent: true, depthWrite: false, name: 'holo-hull', side: FrontSide })
    expect(meshes[0]!.renderOrder).toBeLessThan(0)
    sceneOf(r).updateMatrixWorld(true)
    expect(new Raycaster(new Vector3(0, 50, 0), new Vector3(0, -1, 0)).intersectObject(group, true)).toEqual([])
  })

  it('once the hull is shown the camera frames all of it, and near/far hold it; without it, the grids alone', async () => {
    // a hull far larger than the bay (metres): 40 x 10 x 200 around the origin
    const big = { placed, hull: prepareHull(new Mesh(new BoxGeometry(40, 10, 200))), model }
    let camera: PerspectiveCamera | null = null
    const Grab = (): null => {
      camera = useThree((s) => s.camera) as PerspectiveCamera
      return null
    }
    const corners: Vector3[] = []
    for (const x of [-20, 20]) for (const y of [-5, 5]) for (const z of [-100, 100]) corners.push(new Vector3(x, y, z).divideScalar(1.25))
    const seen = (c: Vector3): boolean => {
      const cam = camera!
      cam.updateMatrixWorld(true)
      const p = c.clone().project(cam)
      const d = c.distanceTo(cam.position)
      return Math.abs(p.x) <= 1.0001 && Math.abs(p.y) <= 1.0001 && d > cam.near && d < cam.far
    }
    await ReactThreeTestRenderer.create(
      <>
        <HoldScene {...props} holo={big} />
        <Grab />
      </>
    )
    expect(corners.every(seen)).toBe(true)
    await ReactThreeTestRenderer.create(
      <>
        <HoldScene {...props} holo={{ ...big, hull: null }} />
        <Grab />
      </>
    )
    // the grids alone: the hull's far ends fall outside the view
    expect(corners.every(seen)).toBe(false)
  })

  it('draws no hull until the model has loaded, the grids already placed', async () => {
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} holo={holo(false)} />)
    expect(r.scene.findAllByProps({ name: 'holo-hull' })).toHaveLength(0)
    expect(positionOf(r, 'bay:b1')).toEqual([10, 3, -20])
  })

  it('a dragged box lands where the pointer is inside the placed grid', async () => {
    const moved: BoxPlacement[] = []
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} holo={holo()} onMoveBox={(p) => moved.push(p)} />)
    await r.fireEvent(r.scene.findByProps({ name: 'box:a' }), 'pointerDown', { stopPropagation: () => {} })
    sceneOf(r).updateMatrixWorld(true)
    // the grid is turned a quarter: bay-local (x, z) = (1, 7) sits at world (10 + (7 - 4), 3, -20 - (1 - 2))
    await r.fireEvent(r.scene.findByProps({ name: 'drag-plane:b1' }), 'pointerMove', { stopPropagation: () => {}, ray: down(13, -19) })
    await ReactThreeTestRenderer.act(async () => {
      window.dispatchEvent(new Event('pointerup'))
    })
    // a 2 x 2 box centred on (1, 7): its corner at (0, 6)
    expect(moved).toEqual([expect.objectContaining({ boxId: 'a', bayId: 'b1', x: 0, z: 6 })])
  })

  it('puts the OFF-GRID pad beside the placed grids', async () => {
    const off: BoxPlacement = { boxId: 'z', bayId: 'offgrid', x: 0, y: 0, z: 0, w: 2, l: 4, h: 2, rotated: false }
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} boxes={[...props.boxes, box('z', null)]} offGrid={[off]} holo={holo()} />)
    // the placed bay spans x 6..14 once turned: the pad (2 wide) starts 2 cells past it
    expect(positionOf(r, 'offgrid-pad')[0]).toBeCloseTo(14 + 2 + 1)
  })

  describe('holoView: what the canvas draws for the hologram and its load status', () => {
    const lift: Bay = { ...bay, id: 'lift', x: 8, w: 2, l: 2, h: 2, autoLoad: false }
    const ship: ShipHold = { ...hold, bays: [bay, lift] }
    const entry = (grids: HoloEntry['grids']): HoloEntry => ({ slug: 'test-ship', verified: false, model, grids })
    const calibrated = entry({ b1: { x: 0, y: 0, z: 0, rotY: 0 } })
    const loaded = prepareHull(new Mesh(new BoxGeometry(1, 1, 1)))

    it("without a calibration, today's view", () => {
      expect(holoView(ship, null, 'off', null)).toEqual({ hold: ship, hullOnly: false, note: null })
    })

    it('while the model loads, the main grids already stand at their placements, without the hull', () => {
      const v = holoView(ship, calibrated, 'loading', null)
      expect(v.hold.bays.map((b) => b.id)).toEqual(['b1'])
      expect(v.holo).toMatchObject({ hull: null })
      expect(v.note).toBe(LOADING_HOLOGRAM)
    })

    it('once loaded, the hull joins them and the note goes', () => {
      const v = holoView(ship, calibrated, 'ready', loaded)
      expect(v.holo?.hull).toBe(loaded)
      expect(v.note).toBeNull()
    })

    it("offline or failing: today's view (every bay, no hologram) and HOLOGRAM UNAVAILABLE", () => {
      expect(holoView(ship, calibrated, 'unavailable', null)).toEqual({ hold: ship, hullOnly: false, note: 'HOLOGRAM UNAVAILABLE' })
    })

    it("a ship without grid data keeps today's whole view, the hull behind it as a background, with a note", () => {
      expect(holoView(ship, entry({}), 'loading', null)).toEqual({ hold: ship, hullOnly: false, note: LOADING_HOLOGRAM })
      const v = holoView(ship, entry({}), 'ready', loaded)
      // every bay (the reference ones too) at its schematic place: nothing disappears
      expect(v.hold).toBe(ship)
      expect(v.holo).toEqual({ placed: undefined, hull: loaded, model })
      expect(v.hullOnly).toBe(true)
      expect(v.note).toBe('NO CARGO GRID DATA FOR THIS SHIP YET')
      expect(NO_GRID_DATA).toBe(v.note)
    })
  })

  it("hull as a background: the bays, boxes and OFF-GRID pad stay where today's view puts them, and moves work", async () => {
    const off: BoxPlacement = { boxId: 'z', bayId: 'offgrid', x: 0, y: 0, z: 0, w: 2, l: 4, h: 2, rotated: false }
    const moved: BoxPlacement[] = []
    const background = { hull: prepareHull(new Mesh(new BoxGeometry(40, 10, 80))), model }
    const r = await ReactThreeTestRenderer.create(
      <HoldScene {...props} boxes={[...props.boxes, box('z', null)]} offGrid={[off]} holo={background} onMoveBox={(p) => moved.push(p)} />
    )
    expect(r.scene.findAllByProps({ name: 'holo-hull' })).toHaveLength(1)
    const plain = await ReactThreeTestRenderer.create(<HoldScene {...props} boxes={[...props.boxes, box('z', null)]} offGrid={[off]} />)
    for (const name of ['bay:b1', 'cargo:b1', 'offgrid-pad']) expect(positionOf(r, name), name).toEqual(positionOf(plain, name))
    await r.fireEvent(r.scene.findByProps({ name: 'box:a' }), 'pointerDown', { stopPropagation: () => {} })
    sceneOf(r).updateMatrixWorld(true)
    // bay-local (1, 1): the bay's centre (where the pad's company puts it) less half its 4 x 8 footprint, plus 1
    const [cx, , cz] = positionOf(r, 'cargo:b1') as [number, number, number]
    await r.fireEvent(r.scene.findByProps({ name: 'drag-plane:b1' }), 'pointerMove', { stopPropagation: () => {}, ray: down(cx - 1, cz - 3) })
    await ReactThreeTestRenderer.act(async () => {
      window.dispatchEvent(new Event('pointerup'))
    })
    expect(moved).toEqual([expect.objectContaining({ boxId: 'a', bayId: 'b1', x: 0, z: 0 })])
  })

  it('draws the selected grid in cyan (the calibration tool)', async () => {
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} holo={holo()} selectedBay="b1" />)
    const edges = r.scene.findByProps({ name: 'edges:b1' }).instance as unknown as { material: { color: { getHexString: () => string } } }
    expect(edges.material.color.getHexString()).toBe('4fd1d9')
  })
})

describe('FRONT and RAMP marks', () => {
  /** the marks' chips: their text and class */
  const chips = (): { text: string; className: string }[] =>
    html.children.flatMap((c) => {
      const props = (c as { props?: { className?: string; 'aria-label'?: string } } | null)?.props
      return props?.className?.startsWith('hold-mark-chip') ? [{ text: props['aria-label'] ?? '', className: props.className }] : []
    })
  const texts = (): string[] => chips().map((c) => c.text)
  const withExit: ShipHold = { ...hold, bays: [{ ...bay, exits: ['z-'] }], fore: { face: 'z-', known: true } }

  it('draws a green FRONT arrow past the bow end and an amber RAMP strip outside the entrance', async () => {
    html.children = []
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} hold={withExit} />)
    const arrow = r.scene.findByProps({ name: 'front-arrow' }).instance as unknown as { material: { color: { getHexString: () => string } } }
    expect(arrow.material.color.getHexString()).toBe('5fbf7a')
    expect(r.scene.findAllByProps({ name: 'ramp:z-' })).toHaveLength(1)
    const front = (r.scene.findByProps({ name: 'front:z-' }).instance as unknown as { position: Vector3 }).position
    // the bay spans z -4..4: the arrow stands beyond the ramp at the bow
    expect(front.z).toBeLessThan(-4 - 1.5)
    // the ramp at the bow is named in the FRONT chip, so the two never sit on top of each other
    expect(chips()).toEqual([{ text: 'FRONT · RAMP', className: 'hold-mark-chip green' }])
  })

  it('an unauthored bow reads FRONT in green, the arrow is green too; no exit data, no ramp', async () => {
    html.children = []
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} hold={{ ...hold, fore: { face: 'z-', known: false } }} />)
    const arrow = r.scene.findByProps({ name: 'front-arrow' }).instance as unknown as { material: { color: { getHexString: () => string } } }
    expect(arrow.material.color.getHexString()).toBe('5fbf7a')
    expect(r.scene.findAllByProps({ name: 'hold-compass' })).toHaveLength(1)
    expect(r.scene.findAllByProps({ name: 'ramp-fill' })).toHaveLength(0)
    expect(chips()).toEqual([{ text: 'FRONT', className: 'hold-mark-chip green' }])
  })

  it('are never a pick target', async () => {
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} hold={withExit} />)
    const marks = r.scene.findByProps({ name: 'hold-compass' }).instance as unknown as Object3D
    ;(r.scene.instance as unknown as Object3D).updateMatrixWorld(true)
    for (const z of [-5, -6, -7, -8, -9])
      expect(new Raycaster(new Vector3(0, 10, z), new Vector3(0, -1, 0)).intersectObject(marks, true)).toEqual([])
  })

  it('follow the hologram grids', async () => {
    const placed = { b1: { position: [10, 3, -20] as [number, number, number], rotation: [0, 0, 0] as [number, number, number] } }
    const model = { scale: 1, rotation: [0, 0, 0] as [number, number, number], offset: [0, 0, 0] as [number, number, number] }
    const r = await ReactThreeTestRenderer.create(<HoldScene {...props} hold={withExit} holo={{ placed, hull: null, model }} />)
    const ramp = (r.scene.findByProps({ name: 'ramp:z-' }).instance as unknown as { position: Vector3 }).position
    expect(ramp.x).toBeCloseTo(10)
    expect(ramp.z).toBeLessThan(-24)
  })
})

describe('an estimated hologram (resolveHologram)', () => {
  const hull = prepareHull(new Mesh(new BoxGeometry(10, 8, 40)))
  it('a seed stays a hull with no grids until its model is ready (LOADING HOLOGRAM), then becomes the estimate', () => {
    const seed = holoSeed('test-ship')
    expect(resolveHologram(seed, hold, 'loading', null)).toBe(seed)
    expect(holoView(hold, resolveHologram(seed, hold, 'loading', null), 'loading', null).note).toBe(LOADING_HOLOGRAM)
    const made = resolveHologram(seed, { ...hold, fore: { face: 'z+', known: true } }, 'ready', hull)!
    expect(made).toMatchObject({ slug: 'test-ship', source: 'estimate', model: { rotation: [0, 180, 0] } })
    expect(made.seed).toBeUndefined()
    expect(Object.keys(made.grids)).toEqual(['b1'])
    const view = holoView(hold, made, 'ready', hull)
    expect(view.hullOnly).toBe(false)
    expect(view.holo?.placed?.b1).toBeDefined()
  })

  it("a FleetYards entry that places only some grids gets the estimate's placements for the others, its own kept", () => {
    const two = { ...hold, bays: [hold.bays[0]!, { ...hold.bays[0]!, id: 'b2', x: hold.bays[0]!.x + 10 }] }
    const fy: HoloEntry = { slug: 'test-ship', verified: false, model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] }, grids: { b1: { x: 1, y: 2, z: 3, rotY: 90 } }, source: 'fleetyards', seed: true, gameVersion: 'v1' }
    expect(resolveHologram(fy, two, 'loading', null)).toBe(fy)
    const made = resolveHologram(fy, two, 'ready', hull)!
    expect(made).toMatchObject({ source: 'fleetyards', gameVersion: 'v1', model: fy.model })
    expect(made.seed).toBeUndefined()
    expect(made.grids.b1).toEqual({ x: 1, y: 2, z: 3, rotY: 90 })
    expect(made.grids.b2).toBeDefined()
  })

  it('any other entry is drawn as it is', () => {
    const e: HoloEntry = { slug: 's', verified: false, model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] }, grids: {}, source: 'hand' }
    expect(resolveHologram(e, hold, 'ready', hull)).toBe(e)
    expect(resolveHologram(null, hold, 'ready', hull)).toBeNull()
  })
})
