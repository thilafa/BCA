// The DOM text of the 3D route map: place and body names culled by priority, and the polar grid with
// its distance rings.
import { Html } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { useMemo, useRef, useState } from 'react'
import { noRaycast } from '../../hold/holdGeometry'
import { useHtmlTarget } from '../../hold/htmlTarget'
import { gridRings, polarGridSegments, type V3 } from '../mapGeometry'
import { cullLabels } from '../mapModel'
import { GRID, LABEL_MIN_PX, fmt, lineGeometry, scratch, useGeometry } from './kit'

/** The polar grid on the ecliptic with its distance rings labelled in the view's unit. */
export function PolarGrid({ extent, unit }: { extent: number; unit: string }): React.JSX.Element {
  const htmlTarget = useHtmlTarget()
  const { radii } = useMemo(() => gridRings(extent), [extent])
  const geometry = useGeometry(() => lineGeometry(polarGridSegments(radii)), [radii])
  return (
    <group name="polar-grid">
      <lineSegments geometry={geometry} name="grid-lines" raycast={noRaycast}>
        <lineBasicMaterial color={GRID} transparent opacity={0.7} depthWrite={false} />
      </lineSegments>
      {radii.map((r) => (
        <Html key={r} portal={htmlTarget} position={[0, 0, -r]} center pointerEvents="none" zIndexRange={[5, 0]}>
          <span className="map-grid-label">
            {fmt(r)} {unit}
          </span>
        </Html>
      ))}
    </group>
  )
}

export interface LabelItem {
  id: string
  text: string
  world: V3
  priority: number
}

/** Place and body names, culled every frame so none sits within LABEL_MIN_PX of a higher-priority one. */
export function Labels({ items }: { items: LabelItem[] }): React.JSX.Element {
  const htmlTarget = useHtmlTarget()
  const camera = useThree((s) => s.camera)
  const size = useThree((s) => s.size)
  const invalidate = useThree((s) => s.invalidate)
  // before the first frame: the stops only
  const [shown, setShown] = useState<Set<string>>(() => new Set(items.filter((i) => i.priority >= 5).map((i) => i.id)))
  const last = useRef<Set<string>>(new Set())
  useFrame(() => {
    const onScreen: { id: string; priority: number; screen: [number, number] }[] = []
    for (const it of items) {
      const v = scratch.set(...it.world).project(camera)
      if (v.z > 1 || Math.abs(v.x) > 1.2 || Math.abs(v.y) > 1.2) continue
      onScreen.push({ id: it.id, priority: it.priority, screen: [((v.x + 1) / 2) * size.width, ((1 - v.y) / 2) * size.height] })
    }
    const keep = cullLabels(onScreen, LABEL_MIN_PX)
    const prev = last.current
    if (keep.size === prev.size && [...keep].every((id) => prev.has(id))) return
    last.current = keep
    setShown(keep)
    // a label that just mounted is positioned on the next frame
    invalidate()
  })
  return (
    <group name="labels">
      {items
        .filter((it) => shown.has(it.id))
        .map((it) => (
          <Html key={it.id} portal={htmlTarget} position={it.world} pointerEvents="none" zIndexRange={[15, 5]}>
            <span className={`map-label${it.priority >= 5 ? ' stop' : ''}`}>{it.text}</span>
          </Html>
        ))}
    </group>
  )
}
