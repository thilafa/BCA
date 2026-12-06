// The hold's orientation marks (holdCompass): a solid green FRONT arrow on the floor past the bow end of the grids
// (amber when the bow is the convention, not authored) and an amber RAMP strip outside every side cargo comes in by,
// named by screen-space chips (a fixed size on screen whatever the camera distance). Thick enough that a SIDE view
// still shows them edge-on; never a pick target, and the chips never take the pointer (.hold-html).
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { BoxGeometry, EdgesGeometry, ExtrudeGeometry, Shape, ShapeGeometry, Vector3 } from 'three'
import { chipText, placeChip, type HoldCompassData, type MarkChip, type RampMarker } from './holdCompass'
import { noRaycast, type Vec3 } from './holdGeometry'
import { HoldHtml } from './HoldHtml'

const GREEN = '#5fbf7a'
const AMBER = '#f2a53a'
/** the marks sit this far (cells) above the floor they mark, clear of the floor lattice */
const LIFT = 0.02

/** a solid arrow pointing toward -z, its centre at the origin, standing on y = 0 and `thick` tall */
function arrowGeometry(length: number, width: number, thick: number): ExtrudeGeometry {
  const head = length * 0.42
  const shaft = width * 0.42
  // drawn in x/y pointing +y, then laid down: +y turns to -z and the extrusion stands up along +y
  const s = new Shape()
  s.moveTo(-shaft / 2, -length / 2)
  s.lineTo(shaft / 2, -length / 2)
  s.lineTo(shaft / 2, length / 2 - head)
  s.lineTo(width / 2, length / 2 - head)
  s.lineTo(0, length / 2)
  s.lineTo(-width / 2, length / 2 - head)
  s.lineTo(-shaft / 2, length / 2 - head)
  s.closePath()
  const g = new ExtrudeGeometry(s, { depth: thick, bevelEnabled: false })
  g.rotateX(-Math.PI / 2)
  return g
}

/** solid chevrons pointing inward (toward +z, the hold side of a strip facing -z), flat on y = 0 */
function chevrons(span: number, depth: number): ShapeGeometry {
  const n = Math.max(1, Math.min(12, Math.floor(span / (depth * 1.6))))
  const step = span / n
  const half = Math.min(step, depth) * 0.34
  const tip = depth * 0.2
  const t = depth * 0.2
  const shapes: Shape[] = []
  for (let i = 0; i < n; i++) {
    const cx = -span / 2 + step * (i + 0.5)
    // drawn in x/y with the point toward -y, which turns to +z once laid down
    const s = new Shape()
    s.moveTo(cx - half, tip)
    s.lineTo(cx, -tip)
    s.lineTo(cx + half, tip)
    s.lineTo(cx + half, tip + t)
    s.lineTo(cx, -tip + t)
    s.lineTo(cx - half, tip + t)
    s.closePath()
    shapes.push(s)
  }
  const g = new ShapeGeometry(shapes)
  g.rotateX(-Math.PI / 2)
  return g
}

function Ramp({ ramp }: { ramp: RampMarker }): React.JSX.Element {
  const { slab, edges, marks } = useMemo(() => {
    const b = new BoxGeometry(ramp.span, ramp.thick, ramp.depth)
    b.translate(0, ramp.thick / 2, 0)
    return { slab: b, edges: new EdgesGeometry(b), marks: chevrons(ramp.span, ramp.depth) }
  }, [ramp.span, ramp.depth, ramp.thick])
  useEffect(
    () => () => {
      slab.dispose()
      edges.dispose()
      marks.dispose()
    },
    [slab, edges, marks]
  )
  return (
    <group position={[ramp.position[0], ramp.position[1] + LIFT, ramp.position[2]]} rotation={[0, ramp.yaw, 0]} name={`ramp:${ramp.face}`}>
      <mesh geometry={slab} raycast={noRaycast} name="ramp-fill">
        <meshBasicMaterial color={AMBER} transparent opacity={0.42} depthWrite={false} />
      </mesh>
      <lineSegments geometry={edges} raycast={noRaycast} name="ramp-edge">
        <lineBasicMaterial color={AMBER} />
      </lineSegments>
      <mesh geometry={marks} position={[0, ramp.thick + LIFT, 0]} raycast={noRaycast} name="ramp-chevrons">
        <meshBasicMaterial color={AMBER} />
      </mesh>
    </group>
  )
}

/**
 * Keeps a fixed-size chip on screen beside its anchor: pushed on out along `out` (placeChip) every frame the camera
 * moves, so it never covers what it names and stays inside the view. Returns the ref for the chip's element.
 * The chip's size is read from the layout once it is mounted and laid out, and again only when `text` (what the chip
 * says) changes: reading it every frame forces a layout per chip per frame while orbiting (RK-R14).
 */
export function usePlacedChip(anchor: Vec3, out: Vec3, text: string): (el: HTMLElement | null) => void {
  const plate = useRef<HTMLElement | null>(null)
  const measured = useRef<[number, number] | null>(null)
  const invalidate = useThree((s) => s.invalidate)
  const at = useMemo(() => new Vector3(), [])
  const way = useMemo(() => new Vector3(), [])
  useEffect(() => {
    measured.current = null
    invalidate()
  }, [text, invalidate])
  useFrame(({ camera, size }) => {
    const el = plate.current
    if (!el) return
    camera.updateMatrixWorld()
    at.set(...anchor).project(camera)
    if (at.z > 1) return
    const ax = ((at.x + 1) / 2) * size.width
    const ay = ((1 - at.y) / 2) * size.height
    way.set(...out).transformDirection(camera.matrixWorldInverse)
    let box = measured.current
    if (!box) {
      box = [el.offsetWidth, el.offsetHeight]
      // not laid out yet (0 wide): measure again next frame
      if (box[0] > 0) measured.current = box
    }
    const [cx, cy] = placeChip([ax, ay], [way.x, way.y], box, [size.width, size.height])
    el.style.transform = `translate(${(cx - ax).toFixed(1)}px, ${(cy - ay).toFixed(1)}px)`
  })
  // the chip mounts in drei's own root after the frame that placed it: ask for one more frame to push it out
  return useCallback(
    (el: HTMLElement | null) => {
      if (el !== plate.current) measured.current = null
      plate.current = el
      if (el) invalidate()
    },
    [invalidate]
  )
}

/** A mark's name: a fixed-size chip on screen, anchored just beyond its mark (usePlacedChip). */
function Chip({ chip }: { chip: MarkChip }): React.JSX.Element {
  const mounted = usePlacedChip(chip.anchor, chip.out, chipText(chip))
  return (
    <HoldHtml position={chip.anchor} center zIndexRange={[10, 0]}>
      <span ref={mounted} className={`hold-mark-chip ${chip.tone}`} data-mark={chip.key} aria-label={chipText(chip)}>
        {chip.parts.map((p, i) => (
          <span key={i} className={`hold-mark-${p.tone}`}>
            {p.text}
          </span>
        ))}
      </span>
    </HoldHtml>
  )
}

export function HoldMarks({ compass }: { compass: HoldCompassData }): React.JSX.Element {
  const { front, ramps, chips } = compass
  const arrow = useMemo(() => arrowGeometry(front.length, front.width, front.thick), [front.length, front.width, front.thick])
  const outline = useMemo(() => new EdgesGeometry(arrow), [arrow])
  useEffect(
    () => () => {
      arrow.dispose()
      outline.dispose()
    },
    [arrow, outline]
  )
  const color = GREEN
  return (
    <group name="hold-compass">
      <group position={[front.position[0], front.position[1] + LIFT, front.position[2]]} rotation={[0, front.yaw, 0]} name={`front:${front.face}`}>
        <mesh geometry={arrow} raycast={noRaycast} name="front-arrow">
          <meshBasicMaterial color={color} />
        </mesh>
        <lineSegments geometry={outline} raycast={noRaycast} name="front-edge">
          <lineBasicMaterial color="#0b0e10" />
        </lineSegments>
      </group>
      {ramps.map((r, i) => (
        <Ramp key={`${r.face}:${i}`} ramp={r} />
      ))}
      {chips.map((c) => (
        <Chip key={c.key} chip={c} />
      ))}
    </group>
  )
}
