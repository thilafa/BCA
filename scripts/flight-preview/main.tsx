// The dev-only FLIGHT preview: the HUD view with its BCA key (the menu does not open here), rendered from a fixture frame instead of a server,
// so it can be screenshotted against docs/design/flight-hud/prototype.html. Not part of the production build.
// Query: ?skin=keycaps|tiles&frame=full|live|none|changed&ctx=ship|foot&ship=c2|gladius|unknown&mode=scm|nav|inferred
//        &speed=<m/s>&actions=on&pending=<control id>[,<control id>…]
// `layout=mfd` draws the MFD layout (`view=mfd+console|mfd|console` its view on this page) instead of the panels.
// `ship` picks the speeds table row the frame's ship is known as (`unknown`: none, so the dial has no scale), `mode`
// the master mode the frame reports (`inferred`: none; the frame is then re-sent every 100 ms so the dial can infer
// it from the speed), `speed` a speed in place of the frame's. `actions=on` draws ALLOW BCA TO SEND ACTIONS on with
// every control available (the page is this PC's window, so EJECT / EXIT are pressable: hold one to see its bar fill);
// a press is accepted and goes nowhere. `pending` draws those controls pending (e.g. `pending=gear`, `pending=wave`)
// and implies it. `ctx=foot` pins ON FOOT and sends the on-foot actor (the prototype's demo values) in place of the
// frame's sections; `frame=live` sends it LIVE-shaped (no crime stat, jurisdiction or armistice) with the log's in
// their place; `frame=none` still sends no frame, so every reading is unavailable.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/barlow-condensed/500.css'
import '@fontsource/barlow-condensed/600.css'
import '@fontsource/barlow-condensed/700.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/700.css'
import '../../src/client/theme.css'
import type { FlightContext, FlightSkin } from '@shared/telemetry'
import { writeLayout, writePhoneView, writeTabletView } from '../../src/client/flight/mfdPrefs'
import { BcaKey } from '../../src/client/nav/BcaKey'
import { FlightScreen } from '../../src/client/screens/FlightScreen'
import { DEFAULT_OPTIONS, FRAME_NAMES, MODE_NAMES, parsePending, previewApi, PreviewApiProvider, SHIP_NAMES, type FrameName, type ModeName, type ShipName } from './fixtures'

const query = new URLSearchParams(location.search)
function pick<T extends string>(name: string, values: readonly T[], fallback: T): T {
  const v = query.get(name)
  return values.includes(v as T) ? (v as T) : fallback
}
const skin = pick<FlightSkin>('skin', ['keycaps', 'tiles'], 'keycaps')
const frame = pick<FrameName>('frame', FRAME_NAMES, 'full')
const ctx = pick<FlightContext>('ctx', ['ship', 'foot'], 'ship')
const ship = pick<ShipName>('ship', SHIP_NAMES, DEFAULT_OPTIONS.ship)
const mode = query.has('mode') ? pick<ModeName>('mode', MODE_NAMES, 'scm') : null
const speedParam = Number(query.get('speed'))
const speed = query.has('speed') && Number.isFinite(speedParam) ? speedParam : null
const actions = query.get('actions') === 'on'
const pending = parsePending(query.get('pending'))
// the MFD layout is this device's choice, kept in the browser: set it before the first render
if (query.get('layout') === 'mfd' || query.get('layout') === 'panels') writeLayout(query.get('layout') as 'mfd' | 'panels')
const view = query.get('view')
if (view === 'mfd+console' || view === 'mfd') writeTabletView(view)
if (view === 'console' || view === 'mfd') writePhoneView(view)
const api = previewApi(skin, frame, { ship, mode, speed, actions, pending, context: ctx })
// the inferred mode steps per frame: keep the frames coming, as the game would
if (mode === 'inferred') setInterval(() => api.telemetry.push(api.telemetry.telemetryFrame), 100)

function Preview(): React.JSX.Element {
  return (
    <PreviewApiProvider value={api}>
      <div className="shell">
        <main className="screen screen-fixed screen-hud">
          {/* ON FOOT is pinned at mount, as a press on the strip would */}
          <FlightScreen pin={ctx === 'foot' ? 'foot' : null} navKey={<BcaKey light="ok" onOpen={() => {}} />} />
        </main>
      </div>
    </PreviewApiProvider>
  )
}

document.title = `FLIGHT preview · ${skin} · ${frame} · ${ctx} · ${ship}${mode ? ` · ${mode}` : ''}${speed !== null ? ` · ${speed} m/s` : ''}${actions ? ' · actions' : ''}${pending.length ? ` · pending ${pending.join(',')}` : ''}`
createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <Preview />
  </StrictMode>
)
