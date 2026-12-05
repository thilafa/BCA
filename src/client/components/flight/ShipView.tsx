import { masterMode } from '@core/flight/hudModel'
import { useTelemetrySelector } from '../../flight/useTelemetry'
import { GuardedKeys } from './GuardedKeys'
import { HeadingAltitude } from './HeadingAltitude'
import { Keys } from './Key'
import { MasterModeKey } from './MasterModeKey'
import { PowerPanel } from './PowerPanel'
import { QuantumPanel } from './QuantumPanel'
import { RoundButton } from './RoundButton'
import { ShieldsHullFuel } from './ShieldsHullFuel'
import { SpeedDial } from './SpeedDial'
import { WarningMatrix } from './WarningMatrix'

const SHIP_KEYS = ['gear', 'vtol', 'doors', 'locks', 'lights'] as const
const FLIGHT_KEYS = ['dcpl', 'gsafe', 'prox', 'esp'] as const

/**
 * The ship view: the prototype's panels in its rows (instruments, keys, requests), each with its heading. The
 * instruments are live; every key and button is drawn with the state the game reports and, when main allows it,
 * sends its press (`flight.action`); inside ON FOOT's mask nothing is pressable.
 */
export function ShipView(): React.JSX.Element {
  const mode = useTelemetrySelector((f) => masterMode(f?.ship ?? null))
  return (
    <>
      <div className="row inst">
        <section className="pn spd">
          <h3>SPEED</h3>
          <SpeedDial />
        </section>
        <section className="pn nav">
          <h3>HEADING · ALTITUDE</h3>
          <HeadingAltitude />
        </section>
        <div className="right">
          <section className="pn">
            <h3>WARNINGS · STATUS</h3>
            <WarningMatrix />
          </section>
          <section className="pn sf">
            <h3>SHIELDS · HULL · FUEL</h3>
            <ShieldsHullFuel />
          </section>
        </div>
      </div>
      <div className="row deck">
        <section className="pn">
          <h3>POWER</h3>
          <PowerPanel />
        </section>
        <section className="pn">
          <h3>SHIP</h3>
          <div className="keys">
            <Keys ids={SHIP_KEYS} />
          </div>
        </section>
        <section className="pn">
          <h3>FLIGHT</h3>
          <div className="keys">
            <MasterModeKey mode={mode} />
            <Keys ids={FLIGHT_KEYS} />
          </div>
        </section>
      </div>
      <div className="row reqsplit">
        <section className="pn">
          <h3>REQUESTS</h3>
          <div className="reqs r3">
            <RoundButton id="atc" label="ATC" icon="airplane-landing" />
            <RoundButton id="dock" label="DOCKING" icon="crosshair-simple" />
            <RoundButton id="hail" label="HAIL" icon="chat-circle-dots" />
          </div>
        </section>
        <section className="pn">
          <h3>RADAR</h3>
          <RoundButton id="ping" label="PING" icon="broadcast" face="green" />
        </section>
        <section className="pn">
          <h3>QUANTUM</h3>
          <QuantumPanel />
        </section>
        <section className="pn">
          <h3>GUARDED</h3>
          <GuardedKeys />
        </section>
      </div>
    </>
  )
}
