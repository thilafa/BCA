// The hold's orientation marks (holdCompass): a green FRONT arrow on the floor past the bow end of the grids (amber
// FRONT? when the bow is the convention, not authored) and an amber RAMP strip outside every side cargo comes in
// by. Flat on the floor, a little thick so a SIDE view still shows them; never a pick target.
import { useEffect, useMemo } from 'react'
import { BufferGeometry, EdgesGeometry, ExtrudeGeometry, Float32BufferAttribute, PlaneGeometry, Shape } from 'three'
import type { HoldCompassData, RampMarker } from './holdCompass'
import { noRaycast } from './holdGeometry'
import { HoldHtml } from './HoldHtml'

const GREEN = '#5fbf7a'
const AMBER = '#f2a53a'
/** the arrow's thickness (cells): enough to read edge-on */
const ARROW_THICK = 0.18
/** the marks sit this far (cells) above the floor they mark, clear of the floor lattice */
const LIFT = 0.02

export const FRONT_LABEL = 'FRONT'
export const FRONT_GUESS_LABEL = 'FRONT?'
export const RAMP_LABEL = 'RAMP'

/** an arrow pointing toward -z, its centre at the origin, lying on y = 0 and ARROW_THICK tall */
function arrowGeometry(length: number, width: number): ExtrudeGeometry {
  const head = length * 0.45
  const shaft = width * 0.38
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
  const g = new ExtrudeGeometry(s, { depth: ARROW_THICK, bevelEnabled: false })
  g.rotateX(-Math.PI / 2)
  return g
}

/** chevrons pointing inward (toward +z, the hold side of a strip facing -z), as line segments */
function chevrons(span: number, depth: number): BufferGeometry {
  const n = Math.max(1, Math.min(6, Math.floor(span / 2.5)))
  const step = span / n
  const pts: number[] = []
  for (let i = 0; i < n; i++) {
    const cx = -span / 2 + step * (i + 0.5)
    const half = Math.min(step, depth) * 0.3
    pts.push(cx - half, 0, -depth * 0.15, cx, 0, depth * 0.2, cx, 0, depth * 0.2, cx + half, 0, -depth * 0.15)
  }
  return new BufferGeometry().setAttribute('position', new Float32BufferAttribute(pts, 3))
}

function Ramp({ ramp }: { ramp: RampMarker }): React.JSX.Element {
  const { plane, edges, marks } = useMemo(() => {
    const p = new PlaneGeometry(ramp.span, ramp.depth)
    p.rotateX(-Math.PI / 2)
    return { plane: p, edges: new EdgesGeometry(p), marks: chevrons(ramp.span, ramp.depth) }
  }, [ramp.span, ramp.depth])
  useEffect(
    () => () => {
      plane.dispose()
      edges.dispose()
      marks.dispose()
    },
    [plane, edges, marks]
  )
  return (
    <group position={[ramp.position[0], ramp.position[1] + LIFT, ramp.position[2]]} rotation={[0, ramp.yaw, 0]} name={`ramp:${ramp.face}`}>
      <mesh geometry={plane} raycast={noRaycast} name="ramp-fill">
        <meshBasicMaterial color={AMBER} transparent opacity={0.22} depthWrite={false} />
      </mesh>
      <lineSegments geometry={edges} raycast={noRaycast} name="ramp-edge">
        <lineBasicMaterial color={AMBER} />
      </lineSegments>
      <lineSegments geometry={marks} raycast={noRaycast} name="ramp-chevrons">
        <lineBasicMaterial color={AMBER} />
      </lineSegments>
      <HoldHtml position={[0, 0.3, 0]} center zIndexRange={[10, 0]}>
        <span className="hold-ramp-label">{RAMP_LABEL}</span>
      </HoldHtml>
    </group>
  )
}

export function HoldMarks({ compass }: { compass: HoldCompassData }): React.JSX.Element {
  const { front, ramps } = compass
  const arrow = useMemo(() => arrowGeometry(front.length, front.width), [front.length, front.width])
  useEffect(() => () => arrow.dispose(), [arrow])
  const color = front.known ? GREEN : AMBER
  return (
    <group name="hold-compass">
      <group position={[front.position[0], front.position[1] + LIFT, front.position[2]]} rotation={[0, front.yaw, 0]} name={`front:${front.face}`}>
        <mesh geometry={arrow} raycast={noRaycast} name="front-arrow">
          <meshBasicMaterial color={color} transparent opacity={0.85} depthWrite={false} />
        </mesh>
        <HoldHtml position={[0, ARROW_THICK + 0.4, 0]} center zIndexRange={[10, 0]}>
          <span className={`hold-front-label${front.known ? '' : ' guess'}`}>{front.known ? FRONT_LABEL : FRONT_GUESS_LABEL}</span>
        </HoldHtml>
      </group>
      {ramps.map((r, i) => (
        <Ramp key={`${r.face}:${i}`} ramp={r} />
      ))}
    </group>
  )
}
