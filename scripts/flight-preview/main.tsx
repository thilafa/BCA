// The dev-only FLIGHT preview: the tab under the app's top band, rendered from a fixture frame instead of a server,
// so it can be screenshotted against docs/design/flight-hud/prototype.html. Not part of the production build.
// Query: ?skin=keycaps|tiles&frame=full|live|none|changed&ctx=ship|foot
import { StrictMode, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/barlow-condensed/500.css'
import '@fontsource/barlow-condensed/600.css'
import '@fontsource/barlow-condensed/700.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/700.css'
import '../../src/client/theme.css'
import type { FlightContext, FlightSkin } from '@shared/telemetry'
import { TopBand } from '../../src/client/components/TopBand'
import { FlightScreen } from '../../src/client/screens/FlightScreen'
import { FRAME_NAMES, previewApi, PreviewApiProvider, type FrameName } from './fixtures'

const query = new URLSearchParams(location.search)
function pick<T extends string>(name: string, values: readonly T[], fallback: T): T {
  const v = query.get(name)
  return values.includes(v as T) ? (v as T) : fallback
}
const skin = pick<FlightSkin>('skin', ['keycaps', 'tiles'], 'keycaps')
const frame = pick<FrameName>('frame', FRAME_NAMES, 'full')
const ctx = pick<FlightContext>('ctx', ['ship', 'foot'], 'ship')
const api = previewApi(skin, frame)

function Preview(): React.JSX.Element {
  // ON FOOT is shown by pinning it, as a press on the strip does; once, as StrictMode runs the effect twice
  const pinned = useRef(false)
  useEffect(() => {
    if (ctx !== 'foot' || pinned.current) return
    pinned.current = true
    document.querySelector<HTMLButtonElement>('.flight .ctx button:last-child')?.click()
  }, [])
  return (
    <PreviewApiProvider value={api}>
      <div className="shell">
        <TopBand active="flight" log={{ connected: true, path: api.settings?.logPath ?? null }} ship="DRAKE IRONCLAD" telemetry={api.flight?.telemetry ?? null} />
        <main className="screen screen-fixed">
          <FlightScreen />
        </main>
      </div>
    </PreviewApiProvider>
  )
}

document.title = `FLIGHT preview · ${skin} · ${frame} · ${ctx}`
createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <Preview />
  </StrictMode>
)
