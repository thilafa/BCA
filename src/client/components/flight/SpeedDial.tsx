import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ShipSpeeds } from '@core/data/reference'
import { dialScale, effectiveMode, initialMode, modeFromQdrv, stepMode, type DialMode, type DialScale, type ModeState } from '@core/flight/dial'
import { fmtGrouped, NONE } from '@core/flight/format'
import { masterMode } from '@core/flight/hudModel'
import { useBca } from '../../BcaProvider'
import { useTelemetryFrame, useTelemetrySelector } from '../../flight/useTelemetry'
import { DialGlass } from './DialGlass'
import { arc, Eased, f, P, reducedMotion, writeText } from './instrument'
import { Meter, type MeterHandle } from './Meter'

// the prototype's buildDial(): centre and radius of the dial face, and its 270° sweep from −135° to +135°
const CX = 145
const CY = 138
const R = 108
const SWEEP_START = -135
const SWEEP = 270
/** how long the old scale takes to fade out when the ship or the mode changes */
export const SCALE_FADE_MS = 300

/** the angle of `v` on a scale that ends at `end` (prototype `ang`) */
const ang = (v: number, end: number): number => SWEEP_START + (SWEEP * v) / end

/** the Keycaps counter window: three digits at least (prototype `nC`) */
const fmtCounter = (speed: number | null): string => (speed === null || !Number.isFinite(speed) ? NONE : String(Math.round(speed)).padStart(3, '0'))

/** the scale for `speeds` in `mode`, or none for an unknown ship or speeds that give nothing to draw */
function scaleOf(speeds: ShipSpeeds | null, mode: DialMode): DialScale | null {
  if (speeds === null) return null
  const scale = dialScale(speeds, mode)
  return scale.end > 0 ? scale : null
}

const NEEDLE_D = `M${CX - 4.5} ${CY + 24}L${CX - 3} ${CY}L${CX - 1} ${CY - R + 14}h2L${CX + 3} ${CY}L${CX + 4.5} ${CY + 24}z`

/**
 * The fixed part of a scale: the Tiles track up to the red line, the SCM → boost band, ticks every `minor` with
 * a number every `major`, and the red line. Rebuilt only with the ship or the mode (its parent keys it).
 */
function Scale({ scale }: { scale: DialScale }): React.JSX.Element {
  const { end, major, minor, redLine, band } = scale
  const a = (v: number): number => ang(v, end)
  const ticks: React.JSX.Element[] = []
  for (let v = 0; v <= end + 0.1; v += minor) {
    const mj = Math.round(v) % major === 0
    const p = P(CX, CY, R, a(v))
    const g = P(CX, CY, R - (mj ? 16 : 8), a(v))
    ticks.push(<line key={`l${v}`} x1={p[0]} y1={p[1]} x2={g[0]} y2={g[1]} className={mj ? 's-ink' : 's-steel'} strokeWidth={mj ? 2 : 1} />)
    if (mj) {
      const n = P(CX, CY, R - 31, a(v))
      ticks.push(
        <text key={`t${v}`} x={n[0]} y={n[1]} className="ink" fontSize={14} textAnchor="middle" dominantBaseline="central" data-testid="spd-label">
          {Math.round(v)}
        </text>
      )
    }
  }
  const l0 = P(CX, CY, R + 3, a(redLine))
  const l1 = P(CX, CY, R - 22, a(redLine))
  return (
    <>
      <path className="t-only s-hair" d={arc(CX, CY, R + 9, SWEEP_START, a(redLine))} fill="none" strokeWidth={4} />
      {band && <path d={arc(CX, CY, R - 5, a(band[0]), a(band[1]))} fill="none" stroke="#3f8fd6" strokeWidth={6} opacity={0.85} data-testid="spd-band" />}
      {ticks}
      <line x1={l0[0]} y1={l0[1]} x2={l1[0]} y2={l1[1]} className="s-red" strokeWidth={3} data-testid="spd-redline" />
    </>
  )
}

interface ShownScale {
  key: string
  el: React.JSX.Element
}

/**
 * SPEED: the dial with the current ship's scale (ticks, numbers, red line, SCM → boost band) in the effective
 * master mode, the needle (Keycaps) or pointer arc (Tiles) easing to the speed and stopping at the end of the
 * sweep while the number stays exact, and the boost reserve meter under it. With the ship unknown there is no
 * scale: the number and M/S only, as slice 2. The scale is rebuilt only when the ship or the mode changes, the
 * old one fading out; the mode is the one the game reports, else the QDRV lamp's, else the one inferred from the
 * speed (dial.ts).
 */
export function SpeedDial(): React.JSX.Element {
  const speeds = useBca().flight?.speeds ?? null
  // the reported mode renders as the NAV / SCM key does; the inferred one is state only when it changes
  const reported = useTelemetrySelector((f) => masterMode(f?.ship ?? null))
  // the QDRV lamp's mode, a render only when it changes; the scale follows it at once (no hold)
  const fromQdrv = useTelemetrySelector((f) => modeFromQdrv(f?.ship?.warnings ?? null))
  const [inferredMode, setInferredMode] = useState<DialMode>('scm')
  const mode = effectiveMode(reported, fromQdrv, inferredMode)
  // keyed on the ship's class and the mode, not on the `speeds` object: every `flight` message delivers a new one
  const className = speeds?.className ?? null
  const scaleKey = className === null ? '' : `${className}/${mode}`
  const scaleMemo = useRef<{ key: string; scale: DialScale | null } | null>(null)
  if (scaleMemo.current === null || scaleMemo.current.key !== scaleKey) scaleMemo.current = { key: scaleKey, scale: scaleOf(speeds, mode) }
  const scale = scaleMemo.current.scale
  const key = scale ? scaleKey : ''
  const scaleEl = useMemo(() => (scale ? <Scale scale={scale} /> : null), [scale])

  const number = useRef<SVGTextElement>(null)
  const counter = useRef<SVGTextElement>(null)
  const needle = useRef<SVGGElement>(null)
  const pointer = useRef<SVGPathElement>(null)
  const boost = useRef<MeterHandle>(null)
  const scaleRef = useRef(scale)
  scaleRef.current = scale
  const lastSpeed = useRef<number | null>(null)
  // the inferred mode steps on every frame without a render; it becomes state only when it changes
  const inferred = useRef<ModeState>(initialMode())
  const inferredFor = useRef<string | null>(null)
  /** the inference starts over for a new ship: its evidence and any pending hold belong to the ship they came from */
  const resetInferred = (forClass: string | null): void => {
    inferredFor.current = forClass
    inferred.current = initialMode()
    setInferredMode(inferred.current.mode)
  }
  // a ship change with no frame in between (the log's ship) must not draw the new ship on the old inferred mode;
  // the frame path below resets too, for a ship that first shows up in telemetry
  useLayoutEffect(() => {
    if (inferredFor.current !== className) resetInferred(className)
  }, [className])
  const eased = useRef<Eased | null>(null)
  if (eased.current === null) eased.current = new Eased((a) => needle.current?.setAttribute('transform', `rotate(${f(a)} ${CX} ${CY})`))
  useLayoutEffect(() => () => eased.current?.dispose(), [])

  const show = (el: SVGElement | null, on: boolean): void => {
    if (!el) return
    if (on) el.removeAttribute('visibility')
    else el.setAttribute('visibility', 'hidden')
  }

  /** the number, counter, needle and pointer arc for `speed` on the current scale */
  const paint = (speed: number | null): void => {
    writeText(number.current, fmtGrouped(speed))
    number.current?.classList.toggle('na', speed === null)
    writeText(counter.current, fmtCounter(speed))
    const s = scaleRef.current
    const e = eased.current!
    if (s === null || speed === null) {
      e.clear()
      show(needle.current, false)
      show(pointer.current, false)
      return
    }
    const v = Math.min(Math.max(0, speed), s.end)
    e.set(ang(v, s.end))
    pointer.current?.setAttribute('d', arc(CX, CY, R + 9, SWEEP_START, ang(Math.max(1, v), s.end)))
    show(needle.current, true)
    show(pointer.current, true)
  }

  useTelemetryFrame((frame) => {
    const ship = frame?.ship ?? null
    const speed = ship?.speed ?? null
    lastSpeed.current = speed
    boost.current?.set(ship?.boost?.reserves ?? null)
    if (speeds !== null) {
      if (inferredFor.current !== speeds.className) resetInferred(speeds.className)
      // a hold completes on the first frame at or past its mark (≤ 100 ms late at 10 fps), by design: no timer
      inferred.current = stepMode(inferred.current, speed, speeds, Date.now())
      // compared with the rendered state (not the ref before stepping), so a reset on a ship change reaches React;
      // while the game reports the mode or the QDRV lamp implies one, the inferred one draws nothing, so it waits
      const decided = masterMode(ship) !== null || modeFromQdrv(ship?.warnings ?? null) !== null
      if (!decided && inferred.current.mode !== inferredMode) setInferredMode(inferred.current.mode)
    }
    paint(speed)
  })
  // a new scale (or none) repaints the last speed on it: the needle eases to its place on the new sweep
  useLayoutEffect(() => paint(lastSpeed.current), [scale])

  // the scale on show, and the one fading out after a ship or mode change (none under reduced motion)
  const shown = useRef<ShownScale | null>(null)
  const [outgoing, setOutgoing] = useState<ShownScale | null>(null)
  useLayoutEffect(() => {
    const was = shown.current
    shown.current = scaleEl ? { key, el: scaleEl } : null
    if (was === null || was.key === key || reducedMotion()) {
      setOutgoing(null)
      return
    }
    setOutgoing(was)
    const timer = setTimeout(() => setOutgoing(null), SCALE_FADE_MS)
    return () => clearTimeout(timer)
  }, [key, scaleEl])

  return (
    <>
      <svg className="dial" viewBox="0 0 290 270" width="100%" height="100%">
        <defs>
          <linearGradient id="fl-bz" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#70767a" />
            <stop offset=".5" stopColor="#2c3134" />
            <stop offset="1" stopColor="#101315" />
          </linearGradient>
          <radialGradient id="fl-fc" cx=".5" cy=".35" r=".75">
            <stop offset="0" stopColor="#1a1c1c" />
            <stop offset="1" stopColor="#060707" />
          </radialGradient>
        </defs>
        <g className="c-only">
          <circle cx={CX} cy={CY} r={R + 22} fill="url(#fl-bz)" />
          <circle cx={CX} cy={CY} r={R + 10} fill="url(#fl-fc)" stroke="#000" strokeWidth={2} />
        </g>
        {outgoing && (
          <g key={`out:${outgoing.key}`} className="scale out" data-testid="spd-scale-out">
            {outgoing.el}
          </g>
        )}
        {scaleEl && (
          <g key={key} className={`scale${outgoing ? ' in' : ''}`} data-testid="spd-scale">
            {scaleEl}
          </g>
        )}
        {scale && (
          <>
            <path ref={pointer} className="t-only s-ink" fill="none" strokeWidth={4} visibility="hidden" data-testid="spd-arc" />
            <g ref={needle} visibility="hidden" data-testid="spd-needle">
              <g className="c-only">
                <path d={NEEDLE_D} fill="#f4f1e8" />
              </g>
              <g className="t-only">
                <line x1={CX} y1={CY - R + 20} x2={CX} y2={CY - R - 15} className="s-cy" strokeWidth={2.8} />
              </g>
            </g>
            <circle className="c-only" cx={CX} cy={CY} r={11} fill="#15181a" stroke="#000" />
          </>
        )}
        <text ref={number} className={`ink fl-big na${scale ? ' t-only' : ''}`} x={CX} y={CY + 26} fontSize={78} textAnchor="middle" data-testid="spd-value">
          {fmtGrouped(null)}
        </text>
        {/* tiles' M/S has no tracking in the prototype; the 2 px stays only on the scale-less dial (both skins) */}
        <text className={`f-steel${scale ? ' t-only' : ''}`} x={CX} y={CY + 48} fontSize={12} textAnchor="middle" letterSpacing={scale ? undefined : 2}>
          M/S
        </text>
        {scale && (
          <g className="c-only">
            <rect x={CX - 36} y={CY + 44} width={72} height={30} rx={2} fill="#020202" stroke="#3c4144" strokeWidth={1.5} />
            <text ref={counter} className="ink" x={CX} y={CY + 66} fontSize={20} textAnchor="middle" letterSpacing={3} data-testid="spd-counter">
              {NONE}
            </text>
            <text className="ink" x={CX} y={CY - 38} fontSize={11} textAnchor="middle" letterSpacing={2}>
              M/S
            </text>
          </g>
        )}
        <DialGlass cx={CX} cy={CY} r={R + 10} />
      </svg>
      <Meter nov label="BOOST" segments={20} testId="m-boost" ref={boost} />
    </>
  )
}
