import { HeadingAltitude } from './HeadingAltitude'
import { ShieldsHullFuel } from './ShieldsHullFuel'
import { SpeedDial } from './SpeedDial'
import { WarningMatrix } from './WarningMatrix'

/**
 * The ship view: the prototype's panels in its rows (instruments, keys, requests), each with its heading. The
 * instrument row is live; the key and bottom rows fill their bodies next.
 */
export function ShipView(): React.JSX.Element {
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
        </section>
        <section className="pn">
          <h3>SHIP</h3>
        </section>
        <section className="pn">
          <h3>FLIGHT</h3>
        </section>
      </div>
      <div className="row reqsplit">
        <section className="pn">
          <h3>REQUESTS</h3>
        </section>
        <section className="pn">
          <h3>RADAR</h3>
        </section>
        <section className="pn">
          <h3>QUANTUM</h3>
        </section>
        <section className="pn">
          <h3>GUARDED</h3>
        </section>
      </div>
    </>
  )
}
