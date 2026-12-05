import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import '@fontsource/barlow-condensed/400.css'
import '@fontsource/jetbrains-mono/600.css'
import '../flight.css'
import { CONTEXT_HOLD_MS, initialContext, stepContext, type ContextState } from '@core/flight/hudModel'
import type { FlightContext, HudFrame } from '@shared/telemetry'
import { useBca } from '../BcaProvider'
import { useTelemetryFrame, useTelemetrySelector, useTelemetrySubscription } from '../flight/useTelemetry'

/** The HUD's design size: the prototype's 1280x800 without its 52 px stand-in for the app's top band. */
export const STAGE_W = 1280
export const STAGE_H = 800 - 52

/**
 * The shown context: automatic from the frames (stepContext, a 2 s hold), unless the owner pinned one. A timer
 * finishes a hold when no further frame arrives; with no frames at all the context stays as it is.
 */
function useFlightContext(): { shown: FlightContext; press: (c: FlightContext) => void } {
  const { telemetry } = useBca()
  const auto = useRef<ContextState>(initialContext())
  const [autoShown, setAutoShown] = useState<FlightContext>(auto.current.shown)
  const [pinned, setPinned] = useState<FlightContext | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const step = (frame: HudFrame | null): void => {
    const s = stepContext(auto.current, frame, Date.now())
    auto.current = s
    setAutoShown(s.shown)
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
    // a hold under way ends at since + CONTEXT_HOLD_MS: step again then with the frame of that moment
    if (s.candidate !== s.shown) timer.current = setTimeout(() => step(telemetry.telemetryFrame), Math.max(0, s.since + CONTEXT_HOLD_MS - Date.now()))
  }
  useTelemetryFrame(step)
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current)
    },
    []
  )
  // pressing a context pins it; pressing the pinned one again goes back to automatic
  const press = (c: FlightContext): void => setPinned((p) => (p === c ? null : c))
  return { shown: pinned ?? autoShown, press }
}

/** Scales the fixed-size stage to fit its box, centred across. */
function useStageScale(): { box: React.RefObject<HTMLDivElement | null>; transform: string } {
  const box = useRef<HTMLDivElement | null>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = (): void => setSize({ w: el.clientWidth, h: el.clientHeight })
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  if (!size || size.w === 0 || size.h === 0) return { box, transform: 'none' }
  const k = Math.min(size.w / STAGE_W, size.h / STAGE_H)
  const x = Math.max(0, (size.w - STAGE_W * k) / 2)
  return { box, transform: `translate(${x}px, 0) scale(${k})` }
}

/** The FLIGHT tab: the strip and the ship view on a 1280-wide stage scaled to the screen. */
export function FlightScreen(): React.JSX.Element {
  const bca = useBca()
  useTelemetrySubscription()
  const skin = bca.settings?.flight.skin ?? 'keycaps'
  const context = useFlightContext()
  const stage = useStageScale()
  return (
    <div className="flight" data-skin={skin} data-ctx={context.shown} ref={stage.box}>
      <div className="hud" style={{ transform: stage.transform }}>
        <Strip context={context.shown} onContext={context.press} />
        {/* ON FOOT shows the ship panels until the on-foot screen comes (slice 5) */}
        <ShipView />
      </div>
    </div>
  )
}

/** NEXT STOP, the ship and the SHIP / ON FOOT pair. */
function Strip({ context, onContext }: { context: FlightContext; onContext: (c: FlightContext) => void }): React.JSX.Element {
  const { plan, locations, flight } = useBca()
  const next = plan?.nextStop ?? null
  const nextName = next ? (locations.find((l) => l.id === next.locationId)?.name ?? next.locationId) : null
  const shipName = useTelemetrySelector((f) => f?.ship?.name ?? null)
  // the ship's name from the game, else the class Game.log saw (D6)
  const ship = shipName ?? flight?.log.shipClass ?? null
  return (
    <div className="strip">
      <span>NEXT STOP</span>
      {nextName !== null && <strong>{nextName}</strong>}
      {ship !== null && <span className="mono">{ship}</span>}
      <div className="ctx" role="group" aria-label="Context">
        <button type="button" aria-pressed={context === 'ship'} onClick={() => onContext('ship')}>
          SHIP
        </button>
        <button type="button" aria-pressed={context === 'foot'} onClick={() => onContext('foot')}>
          ON FOOT
        </button>
      </div>
    </div>
  )
}

/**
 * The ship view: the prototype's panels in its rows (instruments, keys, requests), each with its heading. The
 * instrument row and the key and bottom rows fill the bodies.
 */
export function ShipView(): React.JSX.Element {
  return (
    <>
      <div className="row inst">
        <section className="pn spd">
          <h3>SPEED</h3>
        </section>
        <section className="pn nav">
          <h3>HEADING · ALTITUDE</h3>
        </section>
        <div className="right">
          <section className="pn">
            <h3>WARNINGS · STATUS</h3>
          </section>
          <section className="pn sf">
            <h3>SHIELDS · HULL · FUEL</h3>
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
