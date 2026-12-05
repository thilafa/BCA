import { useRef } from 'react'
import { fmtGrouped } from '@core/flight/format'
import { useTelemetryFrame } from '../../flight/useTelemetry'
import { writeText } from './instrument'
import { Meter, type MeterHandle } from './Meter'

// the prototype's buildDial(): centre and radius of the dial face
const CX = 145
const CY = 138
const R = 108

/**
 * SPEED: the dial's frame with the speed as the central number and M/S in both skins (D3: no needle, ticks,
 * red line or band before slice 3; Keycaps keeps its bezel and face), and the boost reserve meter under it.
 */
export function SpeedDial(): React.JSX.Element {
  const number = useRef<SVGTextElement>(null)
  const boost = useRef<MeterHandle>(null)
  useTelemetryFrame((frame) => {
    const ship = frame?.ship ?? null
    const speed = ship?.speed ?? null
    writeText(number.current, fmtGrouped(speed))
    number.current?.classList.toggle('na', speed === null)
    boost.current?.set(ship?.boost?.reserves ?? null)
  })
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
        <text ref={number} className="ink fl-big na" x={CX} y={CY + 26} fontSize={78} textAnchor="middle" data-testid="spd-value">
          {fmtGrouped(null)}
        </text>
        <text className="f-steel" x={CX} y={CY + 48} fontSize={12} textAnchor="middle" letterSpacing={2}>
          M/S
        </text>
      </svg>
      <Meter nov label="BOOST" segments={20} testId="m-boost" ref={boost} />
    </>
  )
}
