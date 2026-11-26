// Adapted from SuperCargo (MIT) — src/renderer/src/pages/CargoGridPage.tsx (GridShell)
import { Html } from '@react-three/drei'
import { useMemo } from 'react'
import { BoxGeometry, EdgesGeometry } from 'three'
import { bayCtx } from '@core/hold/frame'
import type { Bay } from '@core/hold/types'
import { bayTransform, type Vec3 } from './holdGeometry'

const CYAN = '#4fd1d9'
const AMBER = '#f2a53a'
const HULL = '#8a959b'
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

export interface BayShellProps {
  bay: Bay
  anchored: boolean
  allBays: Bay[]
}

/** Wireframe bay with a faint fill and its exit marked: reference-only bays (no autoLoad) draw amber. */
export function BayShell({ bay, anchored, allBays }: BayShellProps): React.JSX.Element {
  const geometry = useMemo(() => new BoxGeometry(bay.w, bay.h, bay.l), [bay.w, bay.h, bay.l])
  const edges = useMemo(() => new EdgesGeometry(geometry), [geometry])
  const { position, rotation } = bayTransform(bay, anchored, allBays)
  const line = bay.autoLoad ? HULL : AMBER
  const strip = exitStrip(bay)
  return (
    <group position={position} rotation={rotation} name={`bay:${bay.id}`}>
      <lineSegments geometry={edges}>
        <lineBasicMaterial color={line} transparent opacity={0.6} />
      </lineSegments>
      <mesh geometry={geometry}>
        <meshBasicMaterial color={line} transparent opacity={0.04} depthWrite={false} />
      </mesh>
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
