// Adapted from SuperCargo (MIT) — src/renderer/src/pages/CargoGridPage.tsx (Box)
import { Edges, Html } from '@react-three/drei'
import type { ThreeEvent } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { BufferGeometry, Float32BufferAttribute } from 'three'
import type { Bay, BoxPlacement } from '@core/hold/types'
import { boxSeamSegments, boxWorldPosition, topFaceOffset, type Vec3 } from './holdGeometry'

/** Gap that keeps neighbouring boxes visibly apart, in cells. */
const GAP = 0.06
const BONE = '#dce0d8'
const AMBER = '#f2a53a'
const CYAN = '#4fd1d9'
const SEAM = '#0b0e10'
const DIM_OPACITY = 0.3
const SEAM_OPACITY = 0.4
const CENTRE: Vec3 = [0, 0, 0]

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
  /** another box rests on the middle of its top face: no size label (the badge moves to the centre) */
  covered?: boolean
  onPointerDown?: (e: ThreeEvent<PointerEvent>) => void
}

/**
 * One flat-shaded block inside its bay's group (the parent positions the group), with a seam at
 * every SCU cell boundary and its size (SCU) on its top face.
 */
export function BoxMesh({ placement, bay, color, unknown, badge, selected = false, dimmed, covered = false, onPointerDown }: BoxMeshProps): React.JSX.Element {
  const position = boxWorldPosition(placement, bay)
  const highlighted = badge !== undefined
  const outline = selected ? CYAN : highlighted ? BONE : unknown ? AMBER : null
  const { w, l, h } = placement
  const seams = useMemo(() => new BufferGeometry().setAttribute('position', new Float32BufferAttribute(boxSeamSegments({ w, l, h }, GAP), 3)), [w, l, h])
  useEffect(() => () => seams.dispose(), [seams])
  // every BOX_DIMS size fills its cells exactly, so the volume is the SCU size
  const size = w * l * h
  return (
    <mesh position={position} onPointerDown={onPointerDown} name={`box:${placement.boxId}`}>
      <boxGeometry args={[w - GAP, h - GAP, l - GAP]} />
      <meshStandardMaterial color={color} flatShading roughness={0.9} metalness={0} transparent={dimmed} opacity={dimmed ? DIM_OPACITY : 1} depthWrite={!dimmed} />
      <lineSegments geometry={seams} name="seams">
        <lineBasicMaterial color={SEAM} transparent opacity={dimmed ? SEAM_OPACITY * DIM_OPACITY : SEAM_OPACITY} depthWrite={false} />
      </lineSegments>
      {outline && <Edges color={outline} lineWidth={selected || highlighted ? 2 : 1.5} />}
      {(highlighted || !covered) && (
        <Html position={covered ? CENTRE : topFaceOffset(placement, bay)} center pointerEvents="none" zIndexRange={highlighted ? [20, 0] : [10, 0]}>
          <span className={`hold-box-label${dimmed ? ' dim' : ''}`}>
            {highlighted && <span className="hold-badge">{badge}</span>}
            {!covered && <span className="hold-size">{size}</span>}
          </span>
        </Html>
      )}
    </mesh>
  )
}
