// Adapted from SuperCargo (MIT) — src/renderer/src/pages/CargoGridPage.tsx (GridShell)
import { Html } from '@react-three/drei'
import { useEffect, useMemo } from 'react'
import { BoxGeometry, BufferGeometry, EdgesGeometry, Float32BufferAttribute } from 'three'
import { bayCtx } from '@core/hold/frame'
import type { Bay } from '@core/hold/types'
import { bayTransform, floorGridSegments, heightRuler, type Vec3 } from './holdGeometry'

const CYAN = '#4fd1d9'
const AMBER = '#f2a53a'
const HULL = '#9aa5ab'
const GRID = '#7d878c'
const STRIP = 0.3

/** The exit-face strip: a slab along the floor edge of the exit face, sized and placed in bay axes. */
function exitStrip(bay: Bay): { size: Vec3; position: Vec3 } {
  const ctx = bayCtx(bay, 0)
  const len = (a: 'x' | 'y' | 'z'): number => (a === 'x' ? bay.w : a === 'y' ? bay.h : bay.l)
  const idx = { x: 0, y: 1, z: 2 }
  const size: Vec3 = [0, 0, 0]
  const position: Vec3 = [0, 0, 0]
  size[idx[ctx.cross]] = len(ctx.cross)
  size[idx[ctx.depth]] = STRIP
  size[idx[ctx.up]] = STRIP
  position[idx[ctx.depth]] = bay.exit.dir * (len(ctx.depth) / 2 - STRIP / 2)
  position[idx[ctx.up]] = (ctx.upFlip ? 1 : -1) * (len(ctx.up) / 2 - STRIP / 2)
  return { size, position }
}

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
}

/**
 * Wireframe bay with a faint fill, a 1-SCU lattice on its real floor, a height ruler on its exit-side
 * edge and its exit marked: reference-only bays (no autoLoad) draw amber.
 */
export function BayShell({ bay, anchored, allBays, rulerLabels = false }: BayShellProps): React.JSX.Element {
  const geometry = useMemo(() => new BoxGeometry(bay.w, bay.h, bay.l), [bay.w, bay.h, bay.l])
  const edges = useMemo(() => new EdgesGeometry(geometry), [geometry])
  const grid = useLines(useMemo(() => floorGridSegments(bay), [bay]))
  const ruler = useMemo(() => heightRuler(bay), [bay])
  const rulerLines = useLines(ruler.segments)
  const { position, rotation } = bayTransform(bay, anchored, allBays)
  const line = bay.autoLoad ? HULL : AMBER
  const strip = exitStrip(bay)
  return (
    <group position={position} rotation={rotation} name={`bay:${bay.id}`}>
      <lineSegments geometry={edges}>
        <lineBasicMaterial color={line} transparent opacity={0.9} />
      </lineSegments>
      <mesh geometry={geometry}>
        <meshBasicMaterial color={line} transparent opacity={0.04} depthWrite={false} />
      </mesh>
      <lineSegments geometry={grid} name={`floor-grid:${bay.id}`}>
        <lineBasicMaterial color={bay.autoLoad ? GRID : AMBER} transparent opacity={0.45} depthWrite={false} />
      </lineSegments>
      <lineSegments geometry={rulerLines} name={`ruler:${bay.id}`}>
        <lineBasicMaterial color={line} transparent opacity={0.9} />
      </lineSegments>
      {rulerLabels &&
        ruler.labels.map((t) => (
          <Html key={t.value} position={t.position} center pointerEvents="none" zIndexRange={[5, 0]}>
            <span className="hold-ruler-label">{t.value}</span>
          </Html>
        ))}
      <mesh position={strip.position} name={`exit:${bay.id}`}>
        <boxGeometry args={strip.size} />
        <meshBasicMaterial color={CYAN} transparent opacity={0.85} />
      </mesh>
      <Html position={strip.position} center pointerEvents="none" zIndexRange={[10, 0]}>
        <span className="hold-exit-label">EXIT</span>
      </Html>
    </group>
  )
}
