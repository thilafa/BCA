// Adapted from SuperCargo (MIT) — src/renderer/src/pages/CargoGridPage.tsx (Box)
import { Edges } from '@react-three/drei'
import type { ThreeEvent } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { BufferGeometry, Float32BufferAttribute } from 'three'
import type { Bay, BoxPlacement } from '@core/hold/types'
import { badgeOffset, boxSeamSegments, boxWorldPosition, faceLabelPlanes, noRaycast } from './holdGeometry'
import { HoldHtml } from './HoldHtml'
import { markLabelTexture } from './markLabel'

/** Gap that keeps neighbouring boxes visibly apart, in cells. */
const GAP = 0.06
const BONE = '#dce0d8'
const AMBER = '#f2a53a'
const CYAN = '#4fd1d9'
const SEAM = '#0b0e10'
/** opacity factor of a dimmed box: its body, seams and mark labels alike */
const DIM_OPACITY = 0.7
/** an x-ray box (something else is pinned): its body's opacity, in its own colour (mockup hold2.html) */
const XRAY_FILL = 0.06
/** an x-ray box's edge lines' opacity, in its own colour */
const XRAY_EDGE = 0.45
const SEAM_OPACITY = 0.4

export interface BoxMeshProps {
  placement: BoxPlacement
  bay: Bay
  /** fill color (already desaturated by the caller when dimmed, lightened when bright); the mark labels' plate too */
  color: string
  /** destination unknown: amber outline */
  unknown: boolean
  /** its commodity's 2-character cargo mark, printed on its top and four sides; `??` when unknown */
  mark: string
  /** set when this box is highlighted (in play at the stop): its badge text, the pull order; empty for no badge */
  badge?: string
  /** picked in a list: cyan outline */
  selected?: boolean
  dimmed: boolean
  /**
   * `bright`: hovered or pinned (a list group, a box row, a destination chip): outlined, the caller lightens its fill;
   * `xray`: something else is pinned: a faint fill and edges in its own colour, nothing else (no seams, marks, outline
   * or badge), and never a pick target (LCC-R16). Overrides `dimmed`.
   */
  tone?: 'bright' | 'xray'
  onPointerDown?: (e: ThreeEvent<PointerEvent>) => void
  onPointerUp?: (e: ThreeEvent<PointerEvent>) => void
}

/**
 * One flat-shaded block inside its bay's group (the parent positions the group), with a seam at every SCU cell
 * boundary and its cargo mark (what is inside) printed on its top and four sides, each on a plate of the colour the box
 * is drawn with; its shape tells its size. Seams and labels are never pick targets; a face's depth hides the labels of
 * a box under or behind another. An x-ray box is only a faint body and its edges, and takes no pointer.
 */
export function BoxMesh({ placement, bay, color, unknown, mark, badge, selected = false, dimmed, tone, onPointerDown, onPointerUp }: BoxMeshProps): React.JSX.Element {
  const position = boxWorldPosition(placement, bay)
  const { w, l, h } = placement
  const seams = useMemo(() => new BufferGeometry().setAttribute('position', new Float32BufferAttribute(boxSeamSegments({ w, l, h }, GAP), 3)), [w, l, h])
  useEffect(() => () => seams.dispose(), [seams])
  if (tone === 'xray') {
    return (
      <mesh position={position} name={`box:${placement.boxId}`} raycast={noRaycast}>
        <boxGeometry args={[w - GAP, h - GAP, l - GAP]} />
        <meshBasicMaterial color={color} transparent opacity={XRAY_FILL} depthWrite={false} />
        <Edges color={color} transparent opacity={XRAY_EDGE} />
      </mesh>
    )
  }
  const highlighted = badge !== undefined
  const bright = tone === 'bright'
  const outline = selected ? CYAN : highlighted || bright ? BONE : unknown ? AMBER : null
  const fade = !bright && dimmed ? DIM_OPACITY : 1
  const seeThrough = fade < 1
  return (
    <mesh position={position} onPointerDown={onPointerDown} onPointerUp={onPointerUp} name={`box:${placement.boxId}`}>
      <boxGeometry args={[w - GAP, h - GAP, l - GAP]} />
      <meshStandardMaterial color={color} flatShading roughness={0.9} metalness={0} transparent={seeThrough} opacity={fade} depthWrite={!seeThrough} />
      <lineSegments geometry={seams} name="seams" raycast={noRaycast}>
        <lineBasicMaterial color={SEAM} transparent opacity={SEAM_OPACITY * fade} depthWrite={false} />
      </lineSegments>
      {faceLabelPlanes(placement, bay, GAP).map((label) => (
        <mesh key={label.face} position={label.position} rotation={label.rotation} name="mark-label" userData={{ mark, face: label.face }} raycast={noRaycast}>
          <planeGeometry args={[label.width, label.height]} />
          <meshBasicMaterial map={markLabelTexture(mark, color)} transparent opacity={fade} depthWrite={false} polygonOffset polygonOffsetFactor={-1} />
        </mesh>
      ))}
      {outline && <Edges color={outline} lineWidth={bright ? 3 : selected || highlighted ? 2 : 1.5} />}
      {highlighted && badge !== '' && (
        <HoldHtml position={badgeOffset(placement, bay)} center zIndexRange={[20, 0]}>
          <span className="hold-badge">{badge}</span>
        </HoldHtml>
      )}
    </mesh>
  )
}
