import { useRef } from 'react'
import { fmtEta, NONE } from '@core/flight/format'
import { quantumDestination } from '@core/flight/hudModel'
import { initialLogFlight } from '@core/log/flightLog'
import type { HudFrame, LogFlightState, ShipFrame } from '@shared/telemetry'
import { useBca } from '../../BcaProvider'
import { sameRecord, useTelemetryFrame, useTelemetrySelector } from '../../flight/useTelemetry'
import { RequestSlot } from './Key'

type QuantumState = NonNullable<ShipFrame['quantum']>['state']

/** What the panel renders from: the discrete part of `ship.quantum` (the bars are written per frame). */
type QuantumView = {
  present: boolean
  state: QuantumState | null
  destination: string | null
  /** both ratios full: the drive could engage */
  ready: boolean
  spooled: boolean
  /** the ETA already formatted (`m:ss`), so fractional per-frame seconds change the record only once a second */
  eta: string
}

const NO_LOG = initialLogFlight()

function quantumView(frame: HudFrame | null, log: LogFlightState): QuantumView {
  const ship = frame?.ship ?? null
  const q = ship?.quantum ?? null
  return {
    present: q !== null,
    state: q?.state ?? null,
    destination: quantumDestination(ship, log),
    ready: q !== null && q.spool >= 1 && q.calibration >= 1,
    spooled: q !== null && q.spool >= 1,
    eta: fmtEta(q?.etaSeconds ?? null)
  }
}

/**
 * The ENGAGE key's lamp: cyan `go` while traveling, `amber` while cooling or aligning, `on` once aligned with both
 * ratios full, else dark (full ratios while idle or off are not "ready").
 */
function engageState(v: QuantumView): 'off' | 'amber' | 'on' | 'go' {
  if (v.state === 'traveling') return 'go'
  if (v.state === 'cooldown') return 'amber'
  if (v.state === 'aligning') return v.ready ? 'on' : 'amber'
  return 'off'
}

function engageLegend(v: QuantumView): string {
  if (v.state === 'traveling') return `ETA ${v.eta}`
  if (v.state === 'cooldown') return 'COOLDOWN'
  if (v.state === 'aligning' && !v.ready) return v.spooled ? 'CALIBRATING' : 'SPOOLING'
  return 'ENGAGE'
}

const pct = (ratio: number): string => `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`

/**
 * QUANTUM: the Destination window (telemetry, else what Game.log saw), the Spool and Calib bars and the wide ENGAGE
 * key, drawn with the drive's state and inert. Without `ship.quantum` the bars are unavailable (no fill) and
 * ENGAGE, a toggle-only key, takes its single keycap form (§5.6, R10).
 */
export function QuantumPanel(): React.JSX.Element {
  const { flight } = useBca()
  const log = flight?.log ?? NO_LOG
  const view = useTelemetrySelector((f) => quantumView(f, log), sameRecord)
  const spool = useRef<HTMLElement>(null)
  const calib = useRef<HTMLElement>(null)
  useTelemetryFrame((f) => {
    const q = f?.ship?.quantum ?? null
    for (const [el, ratio] of [
      [spool.current, q?.spool],
      [calib.current, q?.calibration]
    ] as [HTMLElement | null, number | undefined][]) {
      if (!el) continue
      if (ratio === undefined) el.removeAttribute('style')
      else el.style.width = pct(ratio)
    }
  })
  const na = view.present ? '' : ' na'
  return (
    <div className="qgrid">
      <div className="ro">
        <small>DESTINATION</small>
        <div className={`win${view.destination === null ? ' na' : ''}`} data-testid="q-dest">
          {view.destination ?? NONE}
        </div>
      </div>
      <div className="qbars">
        <div className={`qm${na}`} data-testid="q-spool">
          <span>SPOOL</span>
          <i>
            <b ref={spool} />
          </i>
        </div>
        <div className={`qm${na}`} data-testid="q-calib">
          <span>CALIB</span>
          <i>
            <b ref={calib} />
          </i>
        </div>
      </div>
      {view.present ? (
        <button type="button" className="qk" data-id="engage" data-s={engageState(view)} disabled>
          <span className="cap">
            <span className="legend">{engageLegend(view)}</span>
          </span>
        </button>
      ) : (
        <RequestSlot id="engage" legend="ENGAGE" labels={['ENGAGE']} />
      )}
    </div>
  )
}
