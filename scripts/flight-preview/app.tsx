// The dev-only whole-app preview (npm run preview:flight, then /app.html): the real `<App />` (the Shell with its
// BCA key, menu and every view) over a fake BcaApi, so the navigation can be screenshotted against
// docs/design/navigation/. Not part of the production build.
// Query: ?view=<view id>   the view this screen opens on (home, cargo/manifest, cargo/route, cargo/hold, hud,
//                          settings, connections): a CARGO view or the HUD is written as this screen's last module
//                          view before the app loads; Settings and Connections are reached through the menu, as
//                          a screen reopens only module views
//        &menu=open        opens the BCA menu (a press on the key)
//        &chooser=open     opens + CONTRACT's chooser (a CARGO view only: a press on the strip's + CONTRACT)
//        &local=0|1        this screen is a tablet on the LAN (0) or a window on the PC (1, the default)
//        &hud=ship|foot    the HUD's pinned context
//        &setup=1          a first run: no past run, so Home shows SET UP on the PC
//        &reading=<n>      the PC is reading 1 of n captures (READING 1/n): the BCA key's dot blinks, the menu shows the chip
// plus the FLIGHT preview's frame switches for the HUD: frame=, ctx=, ship=, mode=, speed=, actions=on, pending=
// The screen has been on the Route before (Home's CARGO card says `last here: ROUTE`) unless `view` is another CARGO view.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/barlow-condensed/500.css'
import '@fontsource/barlow-condensed/600.css'
import '@fontsource/barlow-condensed/700.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/700.css'
import '../../src/client/theme.css'
import { isViewId, type ViewId } from '@shared/nav'
import type { FlightContext } from '@shared/telemetry'
import { App } from '../../src/client/App'
import { saveNav } from '../../src/client/nav/nav'
import { appApi } from './appFixtures'
import { DEFAULT_OPTIONS, FRAME_NAMES, MODE_NAMES, parsePending, setAppApi, SHIP_NAMES, type FrameName, type ModeName, type ShipName } from './fixtures'

const query = new URLSearchParams(location.search)
function pick<T extends string>(name: string, values: readonly T[], fallback: T): T {
  const v = query.get(name)
  return values.includes(v as T) ? (v as T) : fallback
}
const viewParam = query.get('view')
const view: ViewId = isViewId(viewParam) ? viewParam : 'home'
const local = query.get('local') !== '0'
const hud = query.has('hud') ? pick<FlightContext>('hud', ['ship', 'foot'], 'ship') : null
const frame = pick<FrameName>('frame', FRAME_NAMES, 'full')
const ctx = pick<FlightContext>('ctx', ['ship', 'foot'], 'ship')
const ship = pick<ShipName>('ship', SHIP_NAMES, DEFAULT_OPTIONS.ship)
const mode = query.has('mode') ? pick<ModeName>('mode', MODE_NAMES, 'scm') : null
const speedParam = Number(query.get('speed'))
const speed = query.has('speed') && Number.isFinite(speedParam) ? speedParam : null
const actions = query.get('actions') === 'on'
const pending = parsePending(query.get('pending'))

// this screen's own memory, as the Shell reads it at load: opens on `view`
const moduleView = view === 'hud' || view.startsWith('cargo/')
saveNav({ current: view, hudContext: hud, lastCargo: view.startsWith('cargo/') ? view : 'cargo/route', lastModule: moduleView ? view : null })
const readingParam = Number(query.get('reading'))
const readQueue = Number.isInteger(readingParam) && readingParam >= 1 ? { reading: true, waiting: readingParam - 1, capturedAt: null, fullAt: null, failed: null } : null
setAppApi({ ...appApi(local, view, frame, { ship, mode, speed, actions, pending, context: ctx }, query.get('setup') === '1'), readQueue })

document.title = `BCA preview · ${view} · ${local ? 'PC' : 'tablet'}${query.get('menu') === 'open' ? ' · menu' : ''}`
createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>
)

/** presses a button once the app has drawn it, then runs `then` */
function press(find: () => HTMLElement | null | undefined, then?: () => void): void {
  const started = Date.now()
  const tick = (): void => {
    const el = find()
    if (el) {
      el.click()
      then?.()
    } else if (Date.now() - started < 5000) setTimeout(tick, 50)
  }
  tick()
}
const openMenu = (then?: () => void): void => press(() => document.querySelector<HTMLElement>('.bca-key'), then)
const menuOpen = query.get('menu') === 'open'
// Settings and Connections: through the menu, as on a real screen (a screen never reopens on them)
const menuLabel = view === 'settings' ? 'SETTINGS' : view === 'connections' ? 'CONNECTIONS' : null
if (menuLabel !== null) {
  openMenu(() =>
    press(
      () => [...document.querySelectorAll<HTMLElement>('.bca-menu-foot-btn')].find((b) => b.textContent === menuLabel),
      () => menuOpen && setTimeout(() => openMenu(), 100)
    )
  )
} else if (menuOpen) openMenu()
if (query.get('chooser') === 'open') press(() => document.querySelector<HTMLElement>('.cargo-nav-add'))
