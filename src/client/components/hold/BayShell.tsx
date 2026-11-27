// Adapted from SuperCargo (MIT) — src/renderer/src/pages/CargoGridPage.tsx (GridShell)
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import { BoxGeometry, BufferGeometry, EdgesGeometry, Float32BufferAttribute, Vector3, type Group } from 'three'
import type { Bay } from '@core/hold/types'
import { bayTransform, floorGridSegments, heightRuler, noRaycast, rulerLabelStep, type PlacedBays, type Vec3 } from './holdGeometry'
import { HoldHtml } from './HoldHtml'

const AMBER = '#f2a53a'
const CYAN = '#4fd1d9'
const HULL = '#9aa5ab'
const GRID = '#7d878c'

/** A line geometry from segment endpoints, freed when it is replaced or unmounted. */
function useLines(segments: Float32Array): BufferGeometry {
  const geometry = useMemo(() => new BufferGeometry().setAttribute('position', new Float32BufferAttribute(segments, 3)), [segments])
  useEffect(() => () => geometry.dispose(), [geometry])
  return geometry
}

export interface BayShellProps {
  bay: Bay
  anchored: boolean
  allBays: Bay[]
  /** number the height ruler (one bay carries the numbers; every bay shows its ticks) */
  rulerLabels?: boolean
  /** calibrated scene transforms (the ship hologram) */
  placed?: PlacedBays
  /** drawn cyan: the grid the calibration tool moves */
  selected?: boolean
}

/**
 * Wireframe bay with a faint fill, a 1-SCU lattice on its real floor and a height ruler on its exit-side
 * edge: reference-only bays (no autoLoad) draw amber. The exit side is not drawn (the owner's call); the
 * planner still loads and unloads by it.
 */
export function BayShell({ bay, anchored, allBays, rulerLabels = false, placed, selected = false }: BayShellProps): React.JSX.Element {
  const geometry = useMemo(() => new BoxGeometry(bay.w, bay.h, bay.l), [bay.w, bay.h, bay.l])
  const edges = useMemo(() => new EdgesGeometry(geometry), [geometry])
  const grid = useLines(useMemo(() => floorGridSegments(bay), [bay]))
  const group = useRef<Group>(null)
  // ruler numbers thin out (every 2nd / 4th) when the ticks sit too close on screen
  const [step, setStep] = useState(1)
  const ruler = useMemo(() => heightRuler(bay, step), [bay, step])
  const rulerLines = useLines(ruler.segments)
  // the first two levels' screen distance decides the step; a bay one SCU high needs none
  const levels = useMemo(() => heightRuler(bay).labels.slice(0, 2), [bay])
  const probe = useMemo(() => [new Vector3(), new Vector3()] as const, [])
  useFrame(({ camera, size }) => {
    const g = group.current
    if (!rulerLabels || !g || levels.length < 2) return
    const screen = (v: Vector3, at: Vec3): Vector3 => g.localToWorld(v.set(...at)).project(camera)
    const a = screen(probe[0], levels[0]!.position)
    const b = screen(probe[1], levels[1]!.position)
    const next = rulerLabelStep(Math.hypot(((a.x - b.x) * size.width) / 2, ((a.y - b.y) * size.height) / 2))
    if (next !== step) setStep(next)
  })
  const { position, rotation } = bayTransform(bay, anchored, allBays, placed)
  const line = selected ? CYAN : bay.autoLoad ? HULL : AMBER
  return (
    <group ref={group} position={position} rotation={rotation} name={`bay:${bay.id}`}>
      <lineSegments geometry={edges} raycast={noRaycast} name={`edges:${bay.id}`}>
        <lineBasicMaterial color={line} transparent opacity={0.9} />
      </lineSegments>
      <mesh geometry={geometry}>
        <meshBasicMaterial color={line} transparent opacity={0.04} depthWrite={false} />
      </mesh>
      <lineSegments geometry={grid} name={`floor-grid:${bay.id}`} raycast={noRaycast}>
        <lineBasicMaterial color={bay.autoLoad ? GRID : AMBER} transparent opacity={0.45} depthWrite={false} />
      </lineSegments>
      <lineSegments geometry={rulerLines} name={`ruler:${bay.id}`} raycast={noRaycast}>
        <lineBasicMaterial color={line} />
      </lineSegments>
      {rulerLabels &&
        ruler.labels.map((t) => (
          <HoldHtml key={t.value} position={t.position} center zIndexRange={[5, 0]}>
            <span className="hold-ruler-label">{t.value}</span>
          </HoldHtml>
        ))}
    </group>
  )
}
