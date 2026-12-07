import { useRef } from 'react'
import { footJurisdiction } from '@core/flight/footModel'
import { fmtFixed, NONE } from '@core/flight/format'
import { initialLogFlight } from '@core/log/flightLog'
import type { Tri } from '@shared/telemetry'
import { useBca } from '../../BcaProvider'
import { useTelemetryFrame, useTelemetrySelector } from '../../flight/useTelemetry'
import { Readout, type ReadoutHandle } from './Readout'

const NO_LOG = initialLogFlight()

const air = (breathable: Tri): string => (breathable === null ? NONE : breathable ? 'BREATHABLE' : 'NOT BREATHABLE')

/**
 * OUTSIDE: Temperature (°C), Gravity (g, one decimal), Pressure and Radiation (one decimal, no unit) written per
 * frame; Air and Jurisdiction (the actor's, else what Game.log saw) render only when they change.
 */
export function OutsidePanel(): React.JSX.Element {
  const { flight } = useBca()
  const log = flight?.log ?? NO_LOG
  const temp = useRef<ReadoutHandle>(null)
  const grav = useRef<ReadoutHandle>(null)
  const press = useRef<ReadoutHandle>(null)
  const rad = useRef<ReadoutHandle>(null)
  useTelemetryFrame((frame) => {
    const out = frame?.actor?.outside ?? null
    temp.current?.set(fmtFixed(out?.temperature ?? null, 0))
    grav.current?.set(fmtFixed(out?.gravity ?? null, 1))
    press.current?.set(fmtFixed(out?.pressure ?? null, 1))
    rad.current?.set(fmtFixed(out?.radiation ?? null, 1))
  })
  const airText = useTelemetrySelector((f) => air(f?.actor?.outside.breathable ?? null))
  const jurisdiction = useTelemetrySelector((f) => footJurisdiction(f?.actor ?? null, log))
  return (
    <div className="rowin">
      <Readout label="TEMPERATURE" unit="°C" testId="ro-otemp" ref={temp} />
      <Readout label="GRAVITY" unit="g" testId="ro-grav" ref={grav} />
      <Readout label="PRESSURE" testId="ro-press" ref={press} />
      <Readout label="RADIATION" testId="ro-rad" ref={rad} />
      <Word label="AIR" text={airText} testId="ro-air" />
      <Word label="JURISDICTION" text={jurisdiction ?? NONE} testId="ro-juris" />
    </div>
  )
}

/** A window holding a word (the label face, smaller), rendered by React since it changes rarely. */
function Word({ label, text, testId }: { label: string; text: string; testId: string }): React.JSX.Element {
  return (
    <div className="ro">
      <small>{label}</small>
      <div className={`win sm${text === NONE ? ' na' : ''}`} data-testid={testId}>
        {text}
      </div>
    </div>
  )
}
