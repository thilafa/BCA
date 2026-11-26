import { useState } from 'react'
import { BcaProvider, useBca } from './BcaProvider'
import { TopBand, type ScreenId } from './components/TopBand'
import { ManifestScreen } from './screens/ManifestScreen'
import { RouteScreen } from './screens/RouteScreen'

const TITLES: Record<ScreenId, string> = { manifest: 'MANIFEST', route: 'ROUTE', settings: 'SETTINGS' }

function Shell(): React.JSX.Element {
  const bca = useBca()
  const [screen, setScreen] = useState<ScreenId>('manifest')
  const shipName = bca.state?.shipName ?? null
  return (
    <div className="shell">
      <TopBand active={screen} log={bca.status?.log} ship={shipName} connected={bca.connected} onSelect={setScreen} />
      <main className="screen">
        {screen === 'manifest' ? (
          <ManifestScreen onOpenSettings={() => setScreen('settings')} />
        ) : screen === 'route' ? (
          <RouteScreen />
        ) : (
          <section className="panel placeholder" aria-label={TITLES[screen]}>
            <h1 className="label">{TITLES[screen]}</h1>
            <p>Screen not built yet.</p>
          </section>
        )}
      </main>
    </div>
  )
}

export function App(): React.JSX.Element {
  return (
    <BcaProvider>
      <Shell />
    </BcaProvider>
  )
}
