import { useEffect, useMemo, useRef } from 'react'
import { fmtFixed, fmtGrouped, fmtHeading, fmtSigned } from '@core/flight/format'
import { createRadarHold } from '@core/flight/radarHold'
import { useTelemetryFrame } from '../../flight/useTelemetry'
import { Eased, f, writeText } from './instrument'
import { Readout, type ReadoutHandle } from './Readout'

// the prototype's heading tape: pixels per degree and the centre of the 298-wide tape
const PPD = 3.6
const HC = 149
// the prototype's altitude tape: pixels per metre and the centre line of the 262-tall tape
const PPU = 0.09
const ALC = 131
const ALT_MAX = 6000

const pad3 = (n: number): string => String(n).padStart(3, '0')

/** The heading tape's fixed ticks: every 5°, numbered every 30°, the cardinals in bold, from −120° to 480°. */
function HeadingTicks(): React.JSX.Element {
  return useMemo(() => {
    const out: React.JSX.Element[] = []
    for (let d = -120; d <= 480; d += 5) {
      const x = f(d * PPD)
      const major = d % 30 === 0
      const mid = d % 10 === 0
      out.push(<line key={`l${d}`} x1={x} x2={x} y1={74} y2={74 - (major ? 15 : mid ? 9 : 5)} className={major ? 's-ink' : 's-steel'} strokeWidth={major ? 1.6 : 1} />)
      if (major) {
        const n = ((d % 360) + 360) % 360
        const cardinal = n % 90 === 0
        // the prototype asks for 700 on N E S W but loads JetBrains Mono at 400 and 600 only, so they draw at 600;
        // the app loads a real 700 (other tabs use it), which drew them heavier than the approved prototype
        out.push(
          <text key={`t${d}`} x={x} y={52} className="ink" fontSize={12} textAnchor="middle" fontWeight={cardinal ? 600 : undefined}>
            {cardinal ? 'NESW'[n / 90] : pad3(n)}
          </text>
        )
      }
    }
    return <>{out}</>
  }, [])
}

/** The altitude tape's fixed ticks: every 100 m, numbered every 500 m, up to 6 000 m. */
function AltitudeTicks(): React.JSX.Element {
  return useMemo(() => {
    const out: React.JSX.Element[] = []
    for (let m = 0; m <= ALT_MAX; m += 100) {
      const y = f(-m * PPU)
      const major = m % 500 === 0
      out.push(<line key={`l${m}`} x1={major ? 98 : 106} x2={116} y1={y} y2={y} className={major ? 's-ink' : 's-steel'} strokeWidth={major ? 1.5 : 1} />)
      if (major)
        out.push(
          <text key={`t${m}`} x={92} y={y + 4} className="ink" fontSize={12} textAnchor="end">
            {m}
          </text>
        )
    }
    return <>{out}</>
  }, [])
}

/**
 * HEADING · ALTITUDE: the heading tape with its boxed readout, the altitude tape with the ground drawn in amber
 * at altitude − radar altitude, and the four windows beside it. Tapes ease to their value; a null reading hides
 * the pointer and shows `—`. The radar altitude goes through the moon-glitch hold first (createRadarHold).
 */
export function HeadingAltitude(): React.JSX.Element {
  const hdgTape = useRef<SVGGElement>(null)
  const hdgText = useRef<SVGTextElement>(null)
  const hdgPointer = useRef<SVGGElement>(null)
  const altTape = useRef<SVGGElement>(null)
  const altText = useRef<SVGTextElement>(null)
  const altPointer = useRef<SVGPathElement>(null)
  const ground = useRef<SVGGElement>(null)
  const groundRect = useRef<SVGRectElement>(null)
  const groundLine = useRef<SVGLineElement>(null)
  const ro = { ground: useRef<ReadoutHandle>(null), vspeed: useRef<ReadoutHandle>(null), g: useRef<ReadoutHandle>(null), gmax: useRef<ReadoutHandle>(null) }
  const eased = useRef<{ hdg: Eased; alt: Eased } | null>(null)
  const radarHold = useRef<ReturnType<typeof createRadarHold> | null>(null)
  radarHold.current ??= createRadarHold()
  if (eased.current === null) {
    eased.current = {
      hdg: new Eased((h) => hdgTape.current?.setAttribute('transform', `translate(${f(HC - h * PPD)} 0)`), 360),
      alt: new Eased((a) => altTape.current?.setAttribute('transform', `translate(0 ${f(ALC + a * PPU)})`))
    }
  }
  useEffect(() => {
    const e = eased.current
    return () => {
      e?.hdg.dispose()
      e?.alt.dispose()
    }
  }, [])

  const show = (el: SVGElement | null, on: boolean): void => {
    if (!el) return
    if (on) el.removeAttribute('visibility')
    else el.setAttribute('visibility', 'hidden')
  }

  useTelemetryFrame((frame) => {
    const ship = frame?.ship ?? null
    const e = eased.current!
    const heading = ship?.heading ?? null
    writeText(hdgText.current, fmtHeading(heading))
    hdgText.current?.classList.toggle('na', heading === null)
    // no reading: the scale dims too (R14), so a tape resting on N / 0 m does not read as a value
    hdgTape.current?.classList.toggle('na', heading === null)
    show(hdgPointer.current, heading !== null)
    if (heading === null) e.hdg.clear()
    else e.hdg.set(((heading % 360) + 360) % 360)

    const altitude = ship?.altitude ?? null
    const radar = radarHold.current!(ship?.radarAltitude ?? null, altitude, Date.now())
    writeText(altText.current, fmtGrouped(altitude))
    altText.current?.classList.toggle('na', altitude === null)
    altTape.current?.classList.toggle('na', altitude === null)
    show(altPointer.current, altitude !== null)
    if (altitude === null) e.alt.clear()
    else e.alt.set(altitude)
    const hasGround = altitude !== null && radar !== null
    show(ground.current, hasGround)
    if (hasGround) {
      const y = String(f(-(altitude - radar) * PPU))
      groundRect.current?.setAttribute('y', y)
      groundLine.current?.setAttribute('y1', y)
      groundLine.current?.setAttribute('y2', y)
    }

    ro.ground.current?.set(fmtGrouped(radar))
    ro.vspeed.current?.set(fmtSigned(ship?.verticalSpeed ?? null))
    ro.g.current?.set(fmtFixed(ship?.g ?? null, 1))
    ro.gmax.current?.set(fmtFixed(ship?.gMax ?? null, 1))
  })

  return (
    <>
      <div className="well tape">
        <svg viewBox="0 0 298 80" width="100%" height="100%">
          <clipPath id="fl-hc">
            <rect x={6} y={32} width={286} height={44} />
          </clipPath>
          <g clipPath="url(#fl-hc)">
            <g ref={hdgTape} className="scale na" transform={`translate(${HC} 0)`} data-testid="hdg-scale">
              <HeadingTicks />
            </g>
          </g>
          <rect x={HC - 32} y={4} width={64} height={26} fill="#0b0e10" className="s-ink" strokeWidth={1.2} />
          <text ref={hdgText} x={HC} y={24} className="ink fl-big na" fontSize={22} textAnchor="middle" data-testid="hdg-value">
            {fmtHeading(null)}
          </text>
          <g ref={hdgPointer} visibility="hidden" data-testid="hdg-pointer">
            <path d={`M${HC - 6} 31h12l-6 8z`} className="cy" />
            <line x1={HC} y1={39} x2={HC} y2={74} className="s-cy" strokeWidth={1.4} />
          </g>
        </svg>
      </div>
      <div className="nav2">
        <div className="well tape">
          <svg viewBox="0 0 124 262" width="100%" height="100%">
            <linearGradient id="fl-ag" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#000" />
              <stop offset=".16" stopColor="#fff" />
              <stop offset=".84" stopColor="#fff" />
              <stop offset="1" stopColor="#000" />
            </linearGradient>
            <mask id="fl-am" maskUnits="userSpaceOnUse" x={0} y={0} width={124} height={262}>
              <rect x={0} y={26} width={124} height={230} fill="url(#fl-ag)" />
            </mask>
            <g mask="url(#fl-am)">
              <g ref={altTape} className="scale na" transform={`translate(0 ${ALC})`} data-testid="alt-scale">
                <g ref={ground} visibility="hidden" data-testid="alt-ground">
                  <rect ref={groundRect} x={0} y={0} width={124} height={400} fill="var(--amber)" opacity={0.16} />
                  <line ref={groundLine} x1={0} x2={124} y1={0} y2={0} stroke="var(--amber)" strokeWidth={1.5} />
                </g>
                <AltitudeTicks />
              </g>
            </g>
            <rect x={6} y={ALC - 15} width={88} height={30} fill="#0b0e10" className="s-ink" strokeWidth={1.2} />
            <text ref={altText} x={50} y={ALC + 8} className="ink fl-big na" fontSize={25} textAnchor="middle" data-testid="alt-value">
              {fmtGrouped(null)}
            </text>
            <path ref={altPointer} d={`M104 ${ALC - 6}v12l-8-6z`} className="cy" visibility="hidden" data-testid="alt-pointer" />
            <text x={10} y={22} className="f-steel" fontSize={10} letterSpacing={2}>
              ALT M
            </text>
          </svg>
        </div>
        <div className="reads">
          <Readout label="ABOVE GROUND" unit="m" testId="ro-ground" ref={ro.ground} />
          <Readout label="VERTICAL SPEED" unit="m/s" testId="ro-vspeed" ref={ro.vspeed} />
          <Readout label="G LOAD" unit="g" testId="ro-g" ref={ro.g} />
          <Readout label="PEAK G" unit="g" testId="ro-gmax" ref={ro.gmax} />
        </div>
      </div>
    </>
  )
}
