import { useId } from 'react'
import type { DialScale } from '@core/flight/dial'
import { fmtGrouped, NONE } from '@core/flight/format'

/**
 * The MFD's instruments, ported from the owner's Role MFD v2 mockup (its dialSvg, hdgTape, altTape, vsTape,
 * shieldRing, healthRing): SVG in a viewBox, so each sizes from the region its page gives it. Every reading the game
 * did not send draws its window as `—` and leaves the needle or tape at rest.
 */

const r2 = (n: number): number => Math.round(n * 100) / 100
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v))
/** a point at angle `a` (degrees from 12 o'clock, clockwise) on a circle */
const P = (cx: number, cy: number, r: number, a: number): [number, number] => {
  const t = (a * Math.PI) / 180
  return [r2(cx + r * Math.sin(t)), r2(cy - r * Math.cos(t))]
}
const arc = (cx: number, cy: number, r: number, a0: number, a1: number): string => {
  const p = P(cx, cy, r, a0)
  const g = P(cx, cy, r, a1)
  return `M${p[0]} ${p[1]}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${g[0]} ${g[1]}`
}
const ok = (n: number | null | undefined): n is number => n !== null && n !== undefined && Number.isFinite(n)

/** The glass over a round instrument: scanlines and a vignette. */
function GlassOver({ id, cx, cy, r }: { id: string; cx: number; cy: number; r: number }): React.JSX.Element {
  return (
    <>
      <defs>
        <pattern id={`${id}s`} width="4" height="3" patternUnits="userSpaceOnUse">
          <rect width="4" height="1" fill="#fff" fillOpacity=".035" />
        </pattern>
        <radialGradient id={`${id}v`} cx=".5" cy=".45" r=".5">
          <stop offset=".62" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity=".3" />
        </radialGradient>
      </defs>
      <circle cx={cx} cy={cy} r={r} fill={`url(#${id}s)`} />
      <circle cx={cx} cy={cy} r={r} fill={`url(#${id}v)`} />
    </>
  )
}

/**
 * A round dial: ticks every `minor`, numbers every `major`, an optional blue band and red line, a needle, an optional
 * amber peak mark, and the value in a window under the hub. No scale (unknown ship): the face and window only.
 */
export function Dial({ scale, value, text, unit, peak, testId }: { scale: DialScale | null; value: number | null; text: string; unit: string; peak?: number | null; testId?: string }): React.JSX.Element {
  const id = `d${useId().replace(/:/g, '')}`
  const CX = 150
  const CY = 150
  const R = 112
  const end = scale?.end ?? 1
  const a = (v: number): number => -135 + (270 * v) / end
  const ticks: React.JSX.Element[] = []
  if (scale) {
    for (let v = 0; v <= scale.end + 1e-6; v += scale.minor) {
      const mj = Math.abs(v / scale.major - Math.round(v / scale.major)) < 1e-6
      const p = P(CX, CY, R, a(v))
      const g = P(CX, CY, R - (mj ? 16 : 8), a(v))
      ticks.push(<line key={`l${v}`} x1={p[0]} y1={p[1]} x2={g[0]} y2={g[1]} className={mj ? 'm-s-ink' : 'm-s-steel'} strokeWidth={mj ? 2 : 1} />)
      if (mj && Math.abs(a(v)) < 125) {
        const n = P(CX, CY, R - 32, a(v))
        ticks.push(
          <text key={`t${v}`} x={n[0]} y={n[1]} className="m-ink" fontSize="15" textAnchor="middle" dominantBaseline="central">
            {Number.isInteger(v) ? v : v.toFixed(1)}
          </text>
        )
      }
    }
  }
  const needle = scale && ok(value) ? a(clamp(value, 0, end)) : -135
  const red = scale ? [P(CX, CY, R + 3, a(scale.redLine)), P(CX, CY, R - 22, a(scale.redLine))] : null
  return (
    <svg viewBox="0 0 300 300" className="m-fill" preserveAspectRatio="xMidYMid meet" aria-hidden="true" data-testid={testId}>
      <defs>
        <linearGradient id={`${id}bz`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#70767a" />
          <stop offset=".5" stopColor="#2c3134" />
          <stop offset="1" stopColor="#101315" />
        </linearGradient>
        <radialGradient id={`${id}fc`} cx=".5" cy=".35" r=".75">
          <stop offset="0" stopColor="#1a1c1c" />
          <stop offset="1" stopColor="#060707" />
        </radialGradient>
      </defs>
      <circle cx={CX} cy={CY} r={R + 24} fill={`url(#${id}bz)`} />
      <circle cx={CX} cy={CY} r={R + 12} fill={`url(#${id}fc)`} stroke="#000" strokeWidth="2" />
      {scale?.band && <path d={arc(CX, CY, R - 5, a(scale.band[0]), a(scale.band[1]))} fill="none" stroke="#3f8fd6" strokeWidth="6" opacity=".85" />}
      {ticks}
      {red && <line x1={red[0][0]} y1={red[0][1]} x2={red[1][0]} y2={red[1][1]} className="m-s-red" strokeWidth="3" />}
      {scale && ok(peak) && (
        <g transform={`rotate(${r2(a(clamp(peak, 0, end)))} ${CX} ${CY})`} data-testid="dial-peak">
          <line x1={CX} y1={CY - R - 4} x2={CX} y2={CY - R + 14} stroke="var(--amber)" strokeWidth="4" />
        </g>
      )}
      <g transform={`rotate(${r2(needle)} ${CX} ${CY})`}>
        <path d={`M${CX - 4.5} ${CY + 24}L${CX - 3} ${CY}L${CX - 1} ${CY - R + 14}h2L${CX + 3} ${CY}L${CX + 4.5} ${CY + 24}z`} fill="#f4f1e8" />
      </g>
      <circle cx={CX} cy={CY} r="11" fill="#15181a" stroke="#000" />
      <text className="m-f-steel m-lb" x={CX} y={CY - 40} fontSize="13" textAnchor="middle" letterSpacing="2">
        {unit}
      </text>
      <rect x={CX - 62} y={CY + 38} width="124" height="54" rx="3" fill="#020202" stroke="#3c4144" strokeWidth="1.5" />
      <text className="m-ink" x={CX} y={CY + 79} fontSize="42" fontWeight="600" textAnchor="middle" letterSpacing="2">
        {text}
      </text>
      <GlassOver id={id} cx={CX} cy={CY} r={R + 12} />
    </svg>
  )
}

/** The heading tape: a 600° strip that slides under a fixed lubber line, with the heading in a box above it. */
export function HeadingTape({ heading, text }: { heading: number | null; text: string }): React.JSX.Element {
  const id = `h${useId().replace(/:/g, '')}`
  const PPD = 3.6
  const HC = 210
  const marks: React.JSX.Element[] = []
  for (let d = -120; d <= 480; d += 5) {
    const x = r2(d * PPD)
    const mj = d % 30 === 0
    const mid = d % 10 === 0
    marks.push(<line key={`l${d}`} x1={x} x2={x} y1="84" y2={84 - (mj ? 16 : mid ? 10 : 5)} className={mj ? 'm-s-ink' : 'm-s-steel'} strokeWidth={mj ? 1.6 : 1} />)
    if (mj) {
      const n = ((d % 360) + 360) % 360
      marks.push(
        <text key={`t${d}`} x={x} y="60" className="m-ink" fontSize="14" textAnchor="middle" fontWeight={n % 90 === 0 ? 600 : undefined}>
          {n % 90 === 0 ? 'NESW'[n / 90] : String(n).padStart(3, '0')}
        </text>
      )
    }
  }
  const hdg = ok(heading) ? ((heading % 360) + 360) % 360 : 0
  return (
    <div className="m-well">
      <svg viewBox="0 0 420 92" className="m-fill" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        <clipPath id={id}>
          <rect x="6" y="40" width="408" height="48" />
        </clipPath>
        <g clipPath={`url(#${id})`}>
          <g transform={`translate(${r2(HC - hdg * PPD)} 0)`}>{marks}</g>
        </g>
        <rect x={HC - 40} y="4" width="80" height="32" fill="#0b0e10" className="m-s-ink" strokeWidth="1.2" />
        <text x={HC} y="29" className="m-ink" fontSize="25" fontWeight="600" textAnchor="middle">
          {text}
        </text>
        <path d={`M${HC - 6} 38h12l-6 8z`} className="m-cy" />
        <line x1={HC} y1="46" x2={HC} y2="84" className="m-s-cy" strokeWidth="1.4" />
      </svg>
    </div>
  )
}

/** The altitude tape, the ground (altitude − above ground) drawn amber under it. */
export function AltitudeTape({ altitude, agl }: { altitude: number | null; agl: number | null }): React.JSX.Element {
  const id = `a${useId().replace(/:/g, '')}`
  const PPU = 0.09
  const ALC = 131
  const marks: React.JSX.Element[] = []
  for (let m = 0; m <= 6000; m += 100) {
    const y = r2(-m * PPU)
    const mj = m % 500 === 0
    marks.push(<line key={`l${m}`} x1={mj ? 98 : 106} x2="116" y1={y} y2={y} className={mj ? 'm-s-ink' : 'm-s-steel'} strokeWidth={mj ? 1.5 : 1} />)
    if (mj)
      marks.push(
        <text key={`t${m}`} x="92" y={y + 4} className="m-ink" fontSize="12" textAnchor="end">
          {m}
        </text>
      )
  }
  const alt = ok(altitude) ? altitude : 0
  const ground = ok(altitude) && ok(agl) ? altitude - agl : null
  return (
    <div className="m-well">
      <svg viewBox="0 0 124 262" className="m-fill" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#000" />
          <stop offset=".16" stopColor="#fff" />
          <stop offset=".84" stopColor="#fff" />
          <stop offset="1" stopColor="#000" />
        </linearGradient>
        <mask id={`${id}m`} maskUnits="userSpaceOnUse" x="0" y="0" width="124" height="262">
          <rect x="0" y="26" width="124" height="230" fill={`url(#${id}g)`} />
        </mask>
        <g mask={`url(#${id}m)`}>
          <g transform={`translate(0 ${r2(ALC + alt * PPU)})`}>
            {ground !== null && (
              <g transform={`translate(0 ${r2(-ground * PPU)})`}>
                <rect x="0" y="0" width="124" height="400" fill="var(--amber)" opacity=".16" />
                <line x1="0" x2="124" y1="0" y2="0" stroke="var(--amber)" strokeWidth="1.5" />
              </g>
            )}
            {marks}
          </g>
        </g>
        <rect x="6" y={ALC - 16} width="90" height="32" fill="#0b0e10" className="m-s-ink" strokeWidth="1.2" />
        <text x="51" y={ALC + 8} className="m-ink" fontSize="23" fontWeight="600" textAnchor="middle">
          {ok(altitude) ? fmtGrouped(altitude) : NONE}
        </text>
        <path d={`M104 ${ALC - 6}v12l-8-6z`} className="m-cy" />
        <text x="10" y="20" className="m-f-steel m-lb" fontSize="12" letterSpacing="2">
          ALT M
        </text>
      </svg>
    </div>
  )
}

/** The vertical speed tape, ±20 m/s. */
export function VsTape({ vs }: { vs: number | null }): React.JSX.Element {
  const marks: React.JSX.Element[] = []
  for (let v = -20; v <= 20; v += 5) {
    const y = 131 - v * 5.5
    marks.push(<line key={`l${v}`} x1={v % 10 === 0 ? 30 : 38} x2="48" y1={y} y2={y} className={v % 10 === 0 ? 'm-s-ink' : 'm-s-steel'} strokeWidth="1.2" />)
    if (v % 10 === 0)
      marks.push(
        <text key={`t${v}`} x="56" y={y + 4} className="m-ink" fontSize="12">
          {v > 0 ? `+${v}` : v}
        </text>
      )
  }
  return (
    <div className="m-well">
      <svg viewBox="0 0 100 262" className="m-fill" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        {marks}
        <line x1="48" x2="48" y1="21" y2="241" className="m-s-hair" strokeWidth="2" />
        {ok(vs) && (
          <g transform={`translate(0 ${r2(-clamp(vs, -20, 20) * 5.5)})`}>
            <path d="M24 125v12l8-6z" className="m-cy" />
            <line x1="32" x2="48" y1="131" y2="131" className="m-s-cy" strokeWidth="2" />
          </g>
        )}
        <text x="8" y="20" className="m-f-steel m-lb" fontSize="12" letterSpacing="2">
          V/S M/S
        </text>
      </svg>
    </div>
  )
}

/** The shield ring: one arc per face, its fill the face's level, amber under half. */
export function ShieldRing({ faces }: { faces: number[] | null }): React.JSX.Element {
  const list = faces && faces.length > 0 ? faces : [0, 0, 0, 0]
  const span = 360 / list.length
  const half = (span - 14) / 2
  return (
    <div className="m-ring">
      <svg viewBox="0 0 196 196" className="m-fill" aria-hidden="true">
        {list.map((raw, i) => {
          const fr = clamp(ok(raw) ? raw : 0, 0, 1)
          const a0 = i * span - half
          const st = faces && fr < 0.5 ? 'var(--amber)' : 'var(--ink)'
          const n = P(98, 98, 86, i * span)
          return (
            <g key={i}>
              <path d={arc(98, 98, 62, a0, a0 + 2 * half)} fill="none" className="m-s-hair" strokeWidth="11" />
              {faces && fr > 0 && <path d={arc(98, 98, 62, a0 + half - half * fr, a0 + half + half * fr)} fill="none" stroke={st} strokeWidth="11" />}
              <text x={n[0]} y={n[1]} fill={st} fontSize="12" fontWeight="600" textAnchor="middle" dominantBaseline="central">
                {faces ? Math.round(fr * 100) : NONE}
              </text>
            </g>
          )
        })}
        <path d="M0 -54L15 -12L42 28L14 22L0 36L-14 22L-42 28L-15 -12Z" transform="translate(98 98) scale(.62)" fill="none" className="m-s-ink" strokeWidth="2.4" />
      </svg>
    </div>
  )
}

/** The health ring: forty segments, lit to the health level, the percentage inside. */
export function HealthRing({ health }: { health: number | null }): React.JSX.Element {
  const id = `hp${useId().replace(/:/g, '')}`
  const lit = ok(health) ? Math.round(clamp(health, 0, 1) * 40) : 0
  const segs: React.JSX.Element[] = []
  for (let i = 0; i < 40; i++) {
    const a = -135 + (270 * (i + 0.5)) / 40
    const p = P(130, 130, 104, a)
    const g = P(130, 130, 82, a)
    segs.push(<line key={i} x1={p[0]} y1={p[1]} x2={g[0]} y2={g[1]} className={i < lit ? 'm-s-ink' : 'm-s-hair'} strokeWidth="6" />)
  }
  return (
    <svg viewBox="0 0 260 260" className="m-fill" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <circle cx="130" cy="130" r="124" fill="#060707" stroke="#454c50" />
      {segs}
      <text className="m-ink m-lb" x="130" y="156" fontSize="82" fontWeight="600" textAnchor="middle">
        {ok(health) ? Math.round(clamp(health, 0, 1) * 100) : NONE}
      </text>
      <text className="m-f-steel m-lb" x="130" y="182" fontSize="14" textAnchor="middle" letterSpacing="2">
        HEALTH %
      </text>
      <GlassOver id={id} cx={130} cy={130} r={124} />
    </svg>
  )
}

const PULSE = ((): string => {
  const p: string[] = []
  for (let x = 0; x <= 258; x += 2) {
    const ph = (x % 64) / 64
    let y = 26
    if (ph > 0.42 && ph < 0.47) y = 32
    else if (ph >= 0.47 && ph < 0.53) y = 6
    else if (ph >= 0.53 && ph < 0.59) y = 40
    else if (ph > 0.72 && ph < 0.84) y = 21
    p.push(`${x},${y}`)
  }
  return p.join(' ')
})()

/** The pulse trace, one beat per period of the heart rate; flat without one. */
export function PulseTrace({ bpm }: { bpm: number | null }): React.JSX.Element {
  const beating = ok(bpm) && bpm > 0
  return (
    <div className="m-well">
      <svg viewBox="0 0 190 46" className="m-fill" preserveAspectRatio="none" aria-hidden="true">
        {beating ? (
          <g className="m-beat" style={{ ['--beat' as string]: `${r2(60 / bpm)}s` }}>
            <polyline points={PULSE} fill="none" className="m-s-ink" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
          </g>
        ) : (
          <line x1="0" x2="190" y1="26" y2="26" className="m-s-hair" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
        )}
      </svg>
    </div>
  )
}
