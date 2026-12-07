import { useRef } from 'react'
import { NONE } from '@core/flight/format'
import { useTelemetryFrame } from '../../flight/useTelemetry'
import { DialGlass } from './DialGlass'
import { P, writeText } from './instrument'

// the prototype's health ring: centre, outer radius, 40 segments over 270° from -135°
const HX = 145
const HY = 130
const HR = 96
const SEGMENTS = 40

const SEGMENT_LINES = Array.from({ length: SEGMENTS }, (_, i) => {
  const a = -135 + (270 * (i + 0.5)) / SEGMENTS
  return [P(HX, HY, HR, a), P(HX, HY, HR - 20, a)] as const
})

/** The prototype's pulse trace: one beat every 64 units, drawn twice over so it scrolls one period and repeats. */
const PULSE_POINTS = (() => {
  const pts: string[] = []
  for (let x = 0; x <= 258; x += 2) {
    const ph = (x % 64) / 64
    let y = 26
    if (ph > 0.42 && ph < 0.47) y = 32
    else if (ph >= 0.47 && ph < 0.53) y = 6
    else if (ph >= 0.53 && ph < 0.59) y = 40
    else if (ph > 0.72 && ph < 0.84) y = 21
    pts.push(`${x},${y}`)
  }
  return pts.join(' ')
})()

const finite = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n)

/**
 * HEALTH: the ring of 40 segments over 270° with the percentage, and the pulse trace beside the `bpm` window. The
 * trace scrolls one beat per heartbeat (`--beat`); without a heart rate (none, negative or not finite) the `bpm`
 * reads `—` and the trace stands still and dimmed (`na`, R33); under reduced motion it stands still too (CSS).
 */
export function HealthPanel(): React.JSX.Element {
  const ring = useRef<SVGGElement>(null)
  const pct = useRef<SVGTextElement>(null)
  const pulse = useRef<HTMLDivElement>(null)
  const bpmWin = useRef<HTMLDivElement>(null)
  const bpm = useRef<HTMLSpanElement>(null)
  useTelemetryFrame((frame) => {
    const actor = frame?.actor ?? null
    const health = finite(actor?.health) ? Math.max(0, Math.min(1, actor.health)) : null
    const lit = health === null ? 0 : Math.round(health * SEGMENTS)
    ring.current?.childNodes.forEach((seg, i) => (seg as SVGElement).setAttribute('class', i < lit ? 's-ink' : 's-hair'))
    writeText(pct.current, health === null ? NONE : String(Math.round(health * 100)))
    pct.current?.classList.toggle('na', health === null)
    // a negative or non-finite rate is not a reading: unknown, like a missing one
    const rate = finite(actor?.heartRate) && actor.heartRate >= 0 ? actor.heartRate : null
    writeText(bpm.current, rate === null ? NONE : String(Math.round(rate)))
    bpmWin.current?.classList.toggle('na', rate === null)
    const beating = rate !== null && rate > 0
    pulse.current?.classList.toggle('na', !beating)
    if (beating) pulse.current?.style.setProperty('--beat', `${Math.round(60000 / rate) / 1000}s`)
    else pulse.current?.style.removeProperty('--beat')
  })
  return (
    <>
      <svg viewBox="0 0 290 250" width="100%" height="100%">
        <g className="c-only">
          <circle cx={HX} cy={HY} r={HR + 20} fill="#060707" stroke="#454c50" />
        </g>
        <g ref={ring} data-testid="hp-ring">
          {SEGMENT_LINES.map(([p, g], i) => (
            <line key={i} x1={p[0]} y1={p[1]} x2={g[0]} y2={g[1]} className="s-hair" strokeWidth={6} />
          ))}
        </g>
        <text ref={pct} className="ink fl-big na" x={HX} y={HY + 26} fontSize={82} textAnchor="middle" data-testid="hp-value">
          {NONE}
        </text>
        <text className="f-steel" x={HX} y={HY + 50} fontSize={12} textAnchor="middle" letterSpacing={2}>
          HEALTH %
        </text>
        <DialGlass cx={HX} cy={HY} r={HR + 20} />
      </svg>
      <div className="pulse na" ref={pulse} data-testid="pulse">
        <div className="well tape">
          <svg viewBox="0 0 190 46" width="100%" height="100%" preserveAspectRatio="none">
            <g className="beat">
              <polyline points={PULSE_POINTS} fill="none" className="s-ink" strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
            </g>
          </svg>
        </div>
        <div className="win na" ref={bpmWin}>
          <span className="bpm" ref={bpm} data-testid="bpm-value">
            {NONE}
          </span>
          <em>bpm</em>
        </div>
      </div>
    </>
  )
}
