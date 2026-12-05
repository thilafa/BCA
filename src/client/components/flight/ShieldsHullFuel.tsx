import { useRef } from 'react'
import { faceLow, meterLevel } from '@core/flight/format'
import { useTelemetryFrame } from '../../flight/useTelemetry'
import { arc, P } from './instrument'
import { Meter, type MeterHandle } from './Meter'

// the prototype's shield ring: centre, arc radius, label radius and the gap between faces
const SX = 98
const SY = 98
const ARC_R = 62
const LABEL_R = 86
const GAP = 14

/** One arc per face in the game's order, each centred on its sector; the faces beside the ship (odd) carry their percent. */
function faceArcs(faces: number[]): string {
  const span = 360 / faces.length
  const half = (span - GAP) / 2
  return faces
    .map((raw, i) => {
      const fr = Math.max(0, Math.min(1, raw))
      const a0 = i * span - half
      const low = faceLow(fr)
      const stroke = low ? 'var(--amber)' : 'var(--fl-ink)'
      const n = P(SX, SY, LABEL_R, i * span)
      const label = i % 2 ? `<text x="${n[0]}" y="${n[1]}" fill="${stroke}" font-size="13" font-weight="600" text-anchor="middle" dominant-baseline="central">${Math.round(fr * 100)}</text>` : ''
      return (
        `<path d="${arc(SX, SY, ARC_R, a0, a0 + 2 * half)}" fill="none" class="s-hair" stroke-width="11"/>` +
        `<path d="${arc(SX, SY, ARC_R, a0 + half - half * fr, a0 + half + half * fr)}" fill="none" stroke="${stroke}" stroke-width="11" data-face="${i}"${low ? ' data-low="true"' : ''}/>` +
        label
      )
    })
    .join('')
}

/**
 * SHIELDS · HULL · FUEL: the shield ring around the ship glyph (a face under half in amber; `na` without
 * shields), Hull as the leading meter, Hydrogen and Quantum coloured by their level.
 */
export function ShieldsHullFuel(): React.JSX.Element {
  const ring = useRef<HTMLDivElement>(null)
  const arcs = useRef<SVGGElement>(null)
  const hull = useRef<MeterHandle>(null)
  const h2 = useRef<MeterHandle>(null)
  const qt = useRef<MeterHandle>(null)
  useTelemetryFrame((frame) => {
    const ship = frame?.ship ?? null
    // shields with no faces are as unavailable as none (R9): there is nothing to draw a sector for
    const faces = ship?.shields && ship.shields.faces.length > 0 ? ship.shields.faces : null
    ring.current?.classList.toggle('na', faces === null)
    if (arcs.current) arcs.current.innerHTML = faces ? faceArcs(faces) : ''
    hull.current?.set(ship?.hull ?? null)
    const hydrogen = ship?.hydrogen ?? null
    h2.current?.set(hydrogen, meterLevel(hydrogen))
    const quantum = ship?.quantumFuel ?? null
    qt.current?.set(quantum, meterLevel(quantum))
  })
  return (
    <>
      <div className="ring na" ref={ring}>
        <svg viewBox="0 0 196 196" width="100%" height="100%">
          <g ref={arcs} />
          <path d="M0 -54L15 -12L42 28L14 22L0 36L-14 22L-42 28L-15 -12Z" transform={`translate(${SX} ${SY}) scale(.62)`} fill="none" className="s-ink" strokeWidth={2.4} />
        </svg>
      </div>
      <div className="meters">
        <Meter lead label="HULL" testId="m-hull" ref={hull} />
        <Meter label="HYDROGEN" testId="m-h2" ref={h2} />
        <Meter label="QUANTUM" testId="m-qt" ref={qt} />
      </div>
    </>
  )
}
