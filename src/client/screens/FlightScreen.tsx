import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import '@fontsource/barlow-condensed/400.css'
import '@fontsource/jetbrains-mono/600.css'
import '../flight.css'
import { CONTEXT_HOLD_MS, initialContext, stepContext, type ContextState } from '@core/flight/hudModel'
import type { FlightContext, HudFrame } from '@shared/telemetry'
import { useBca } from '../BcaProvider'
import { ShipView } from '../components/flight/ShipView'
import { TelemetryMask, useTelemetryFrame, useTelemetrySelector, useTelemetrySubscription } from '../flight/useTelemetry'

/** The HUD's design size: the prototype's 1280x800 without its 52 px stand-in for the app's top band. */
export const STAGE_W = 1280
export const STAGE_H = 800 - 52

/**
 * The shown context: automatic from the frames (stepContext, a 2 s hold), unless the owner pinned one. A timer
 * finishes a hold when no further frame arrives; with no frames at all the context stays as it is. `pin` is a
 * context pinned from the start (the preview page).
 */
function useFlightContext(pin: FlightContext | null): { shown: FlightContext; press: (c: FlightContext) => void } {
  const { telemetry } = useBca()
  const auto = useRef<ContextState>(initialContext())
  const [autoShown, setAutoShown] = useState<FlightContext>(auto.current.shown)
  const [pinned, setPinned] = useState<FlightContext | null>(pin)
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

/** The FLIGHT tab: the strip and the ship view on a 1280-wide stage scaled to the screen. `pin`: a context pinned at mount. */
export function FlightScreen({ pin = null }: { pin?: FlightContext | null } = {}): React.JSX.Element {
  const bca = useBca()
  useTelemetrySubscription()
  const skin = bca.settings?.flight.skin ?? 'keycaps'
  const context = useFlightContext(pin)
  const stage = useStageScale()
  return (
    <div className="flight" data-skin={skin} data-ctx={context.shown} ref={stage.box}>
      <div className="hud" style={{ transform: stage.transform }}>
        <Strip context={context.shown} onContext={context.press} />
        {/* ON FOOT shows the ship panels with every telemetry reading unavailable until the on-foot screen comes (slice 5, R12) */}
        <TelemetryMask.Provider value={context.shown === 'foot'}>
          <ShipView />
        </TelemetryMask.Provider>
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
