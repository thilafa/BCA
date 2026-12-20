import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import '@fontsource/barlow-condensed/400.css'
import '@fontsource/jetbrains-mono/600.css'
import '../flight.css'
import { CONTEXT_HOLD_MS, initialContext, stepContext, type ContextState } from '@core/flight/hudModel'
import type { FlightContext, HudFrame } from '@shared/telemetry'
import { useBca } from '../BcaProvider'
import { FootView } from '../components/flight/FootView'
import { ShipView } from '../components/flight/ShipView'
import { flightSound, readLocalSound } from '../flight/sound'
import { telemetryStateText } from '../flight/statusText'
import { useTelemetryFrame, useTelemetrySelector, useTelemetrySubscription } from '../flight/useTelemetry'
import { viewLabel } from '../nav/nav'
import { ViewStrip } from '../nav/ViewStrip'

/**
 * The stage's design size: the approved CornerHud mockup's 1280x800 without the strip's row (10 px top pad and the
 * 44 px strip with the BCA key), so 1280x746; the 10 px gap under the strip is the stage's top padding. The strip is
 * drawn outside the stage at its real size, so the SHIP / ON FOOT pair keeps its 48 px on any screen (§4); the stage
 * scales the panel rows only.
 */
export const STAGE_W = 1280
export const STAGE_H = 800 - 10 - 44
/** the stage's horizontal padding at the design size */
const STAGE_PAD = 12

/**
 * The shown context: automatic from the frames (stepContext, a 2 s hold), unless the owner pinned one. A timer
 * finishes a hold when no further frame arrives; with no frames at all the context stays as it is. `pin` is a
 * context pinned from the start (the preview page). `pinned` given, the pin is the shell's (one state with the BCA
 * menu's SHIP / ON FOOT, spec §7) and a press goes to `onPress`.
 */
function useFlightContext(
  pin: FlightContext | null,
  control: { pinned: FlightContext | null; onPress: (c: FlightContext) => void } | null
): { shown: FlightContext; press: (c: FlightContext) => void } {
  const { telemetry } = useBca()
  const auto = useRef<ContextState>(initialContext())
  const [autoShown, setAutoShown] = useState<FlightContext>(auto.current.shown)
  const [pinned, setPinned] = useState<FlightContext | null>(pin)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const step = (frame: HudFrame | null): void => {
    const s = stepContext(auto.current, frame, Date.now())
    // frames arrive up to ten times a second: only a changed context reaches React
    if (s.shown !== auto.current.shown) setAutoShown(s.shown)
    auto.current = s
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
  const ownPress = (c: FlightContext): void => setPinned((p) => (p === c ? null : c))
  if (control) return { shown: control.pinned ?? autoShown, press: control.onPress }
  return { shown: pinned ?? autoShown, press: ownPress }
}

/**
 * Scales the fixed-size stage to fit its box, centred across. `inset` is where the scaled panels' side edges fall in
 * the box, so the strip above can line up with them.
 */
function useStageScale(): { box: React.RefObject<HTMLDivElement | null>; transform: string; inset: number } {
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
  if (!size || size.w === 0 || size.h === 0) return { box, transform: 'none', inset: STAGE_PAD }
  const k = Math.min(size.w / STAGE_W, size.h / STAGE_H)
  const x = Math.max(0, (size.w - STAGE_W * k) / 2)
  return { box, transform: `translate(${x}px, 0) scale(${k})`, inset: x + STAGE_PAD * k }
}

export interface FlightScreenProps {
  /** a context pinned at mount (the preview page) */
  pin?: FlightContext | null
  /** the BCA key, first in the strip */
  navKey?: ReactNode
  /** the shell's pinned context (null: automatic); with `onContext`, the strip's pair and the menu are one state */
  context?: FlightContext | null
  /** a press on SHIP or ON FOOT: pins it, or goes back to automatic when it is the pinned one */
  onContext?: (c: FlightContext) => void
  /** the context shown, as it changes (the menu lights it) */
  onShown?: (c: FlightContext) => void
}

/**
 * The HUD: the strip at its real size, then the shown context's view (SHIP: the ship view, ON FOOT: the on-foot view)
 * on a 1280-wide stage scaled to the screen.
 */
export function FlightScreen({ pin = null, navKey, context: pinned = null, onContext, onShown }: FlightScreenProps = {}): React.JSX.Element {
  const bca = useBca()
  useTelemetrySubscription()
  const skin = bca.settings?.flight.skin ?? 'keycaps'
  const context = useFlightContext(pin, onContext ? { pinned, onPress: onContext } : null)
  useEffect(() => onShown?.(context.shown), [context.shown, onShown])
  const stage = useStageScale()
  const sounds = bca.settings?.flight.sounds !== false
  // a tablet with LOCAL SOUND on makes its player when the tab opens, so its first press is not silent (the
  // sample is loaded and the unlock listeners are on before it); the PC's is made by the connection
  useEffect(() => {
    if (!bca.local && sounds && readLocalSound()) flightSound()
  }, [bca.local, sounds])
  return (
    <div className="flight" data-skin={skin} data-ctx={context.shown}>
      <Strip navKey={navKey} context={context.shown} onContext={context.press} inset={stage.inset} />
      <div className="stage" ref={stage.box}>
        <div className="hud" style={{ transform: stage.transform }}>
          {context.shown === 'foot' ? <FootView /> : <ShipView />}
        </div>
      </div>
    </div>
  )
}

/**
 * The BCA key and the dim HUD › SHIP|ON FOOT label, then NEXT STOP, the ship, the connection state while GAME
 * TELEMETRY is on and not connected (§5.5) and the SHIP / ON FOOT pair. `inset`: its side margins, lined up with the
 * stage's panels.
 */
function Strip({
  navKey,
  context,
  onContext,
  inset
}: {
  navKey: ReactNode
  context: FlightContext
  onContext: (c: FlightContext) => void
  inset: number
}): React.JSX.Element {
  const { plan, locations, flight, settings, local } = useBca()
  const next = plan?.nextStop ?? null
  const nextName = next ? (locations.find((l) => l.id === next.locationId)?.name ?? next.locationId) : null
  const shipName = useTelemetrySelector((f) => f?.ship?.name ?? null)
  // the ship's name from the game, else the class Game.log saw (D6)
  const ship = shipName ?? flight?.log.shipClass ?? null
  // a second screen gets the readings only when the owner shares them, and only over HTTPS (server.ts hudAllowed)
  const notShared = !local && settings?.flight.telemetry === true && (!settings.flight.lanTelemetry || window.location.protocol !== 'https:')
  const state = notShared
    ? settings.flight.lanTelemetry
      ? 'TELEMETRY NEEDS HTTPS ON THIS SCREEN'
      : 'TELEMETRY NOT SHARED WITH SECOND SCREENS · SETTINGS › FLIGHT ON THE PC'
    : settings?.flight.telemetry && flight && flight.telemetry.state !== 'connected'
      ? telemetryStateText(flight.telemetry)
      : null
  return (
    <ViewStrip navKey={navKey} label={viewLabel('hud', context)} style={{ marginLeft: inset, marginRight: inset }} stripClassName="strip">
      <span>NEXT STOP</span>
      {nextName !== null && <strong>{nextName}</strong>}
      {ship !== null && <span className="mono ship">{ship}</span>}
      {state !== null && (
        <span className="mono state" data-testid="strip-state">
          {state}
        </span>
      )}
      <div className="ctx" role="group" aria-label="Context">
        <button type="button" aria-pressed={context === 'ship'} onClick={() => onContext('ship')}>
          SHIP
        </button>
        <button type="button" aria-pressed={context === 'foot'} onClick={() => onContext('foot')}>
          ON FOOT
        </button>
      </div>
    </ViewStrip>
  )
}
