// Adapted from SuperCargo (MIT) — src/renderer/src/pages/CargoGridPage.tsx (Box)
import { Edges } from '@react-three/drei'
import type { ThreeEvent } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { BufferGeometry, Float32BufferAttribute } from 'three'
import type { Bay, BoxPlacement } from '@core/hold/types'
import { badgeOffset, boxSeamSegments, boxWorldPosition, noRaycast, topLabelPlane } from './holdGeometry'
import { HoldHtml } from './HoldHtml'
import { sizeLabelTexture } from './sizeLabel'

/** Gap that keeps neighbouring boxes visibly apart, in cells. */
const GAP = 0.06
const BONE = '#dce0d8'
const AMBER = '#f2a53a'
const CYAN = '#4fd1d9'
const SEAM = '#0b0e10'
/** opacity factor of a dimmed box: its body, seams and size label alike */
const DIM_OPACITY = 0.7
const SEAM_OPACITY = 0.4

export interface BoxMeshProps {
  placement: BoxPlacement
  bay: Bay
  /** fill color (already desaturated by the caller when dimmed) */
  color: string
  /** destination unknown: amber outline */
  unknown: boolean
  /** set when this box is highlighted (in play at the stop): its badge text, the pull order; empty for no badge */
  badge?: string
  /** picked in a list: cyan outline */
  selected?: boolean
  dimmed: boolean
  onPointerDown?: (e: ThreeEvent<PointerEvent>) => void
  onPointerUp?: (e: ThreeEvent<PointerEvent>) => void
}

/**
 * One flat-shaded block inside its bay's group (the parent positions the group), with a seam at
 * every SCU cell boundary and its size (SCU) printed on its top face. Seams and label are never pick
 * targets; the top face's depth hides the label of a box under or behind another.
 */
export function BoxMesh({ placement, bay, color, unknown, badge, selected = false, dimmed, onPointerDown, onPointerUp }: BoxMeshProps): React.JSX.Element {
  const position = boxWorldPosition(placement, bay)
  const highlighted = badge !== undefined
  const outline = selected ? CYAN : highlighted ? BONE : unknown ? AMBER : null
  const { w, l, h } = placement
  const seams = useMemo(() => new BufferGeometry().setAttribute('position', new Float32BufferAttribute(boxSeamSegments({ w, l, h }, GAP), 3)), [w, l, h])
  useEffect(() => () => seams.dispose(), [seams])
  const fade = dimmed ? DIM_OPACITY : 1
  const label = topLabelPlane(placement, bay, GAP)
  // every BOX_DIMS size fills its cells exactly, so the volume is the SCU size
  const size = String(w * l * h)
  return (
    <mesh position={position} onPointerDown={onPointerDown} onPointerUp={onPointerUp} name={`box:${placement.boxId}`}>
      <boxGeometry args={[w - GAP, h - GAP, l - GAP]} />
      <meshStandardMaterial color={color} flatShading roughness={0.9} metalness={0} transparent={dimmed} opacity={fade} depthWrite={!dimmed} />
      <lineSegments geometry={seams} name="seams" raycast={noRaycast}>
        <lineBasicMaterial color={SEAM} transparent opacity={SEAM_OPACITY * fade} depthWrite={false} />
      </lineSegments>
      <mesh position={label.position} rotation={label.rotation} name="size-label" raycast={noRaycast}>
        <planeGeometry args={[label.width, label.height]} />
        <meshBasicMaterial map={sizeLabelTexture(size)} transparent opacity={fade} depthWrite={false} polygonOffset polygonOffsetFactor={-1} />
      </mesh>
      {outline && <Edges color={outline} lineWidth={selected || highlighted ? 2 : 1.5} />}
      {highlighted && badge !== '' && (
        <HoldHtml position={badgeOffset(placement, bay)} center zIndexRange={[20, 0]}>
          <span className="hold-badge">{badge}</span>
        </HoldHtml>
      )}
    </mesh>
  )
}
