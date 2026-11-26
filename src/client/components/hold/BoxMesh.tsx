// Adapted from SuperCargo (MIT) — src/renderer/src/pages/CargoGridPage.tsx (Box)
import { Edges, Html } from '@react-three/drei'
import type { ThreeEvent } from '@react-three/fiber'
import type { Bay, BoxPlacement } from '@core/hold/types'
import { boxWorldPosition } from './holdGeometry'

/** Gap that keeps neighbouring boxes visibly apart, in cells. */
const GAP = 0.06
const BONE = '#dce0d8'
const AMBER = '#f2a53a'
const CYAN = '#4fd1d9'
const DIM_OPACITY = 0.25

export interface BoxMeshProps {
  placement: BoxPlacement
  bay: Bay
  /** fill color from boxFill */
  color: string
  /** destination unknown: amber outline */
  unknown: boolean
  /** unload order badge when this box is highlighted */
  badge?: number
  /** picked in a list: cyan outline */
  selected?: boolean
  dimmed: boolean
  onPointerDown?: (e: ThreeEvent<PointerEvent>) => void
}

/** One flat-shaded block inside its bay's group; the parent positions the group. */
export function BoxMesh({ placement, bay, color, unknown, badge, selected = false, dimmed, onPointerDown }: BoxMeshProps): React.JSX.Element {
  const position = boxWorldPosition(placement, bay)
  const highlighted = badge !== undefined
  const outline = selected ? CYAN : highlighted ? BONE : unknown ? AMBER : null
  return (
    <mesh position={position} onPointerDown={onPointerDown} name={`box:${placement.boxId}`}>
      <boxGeometry args={[placement.w - GAP, placement.h - GAP, placement.l - GAP]} />
      <meshStandardMaterial color={color} flatShading roughness={0.9} metalness={0} transparent={dimmed} opacity={dimmed ? DIM_OPACITY : 1} depthWrite={!dimmed} />
      {outline && <Edges color={outline} lineWidth={selected || highlighted ? 2 : 1.5} />}
      {highlighted && (
        <Html center pointerEvents="none" zIndexRange={[20, 0]}>
          <span className="hold-badge">{badge}</span>
        </Html>
      )}
    </mesh>
  )
}
