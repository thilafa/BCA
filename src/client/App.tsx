import { useState } from 'react'
import { BcaProvider, useBca } from './BcaProvider'
import { TopBand, type ScreenId } from './components/TopBand'
import { HoldScreen } from './screens/HoldScreen'
import { ManifestScreen } from './screens/ManifestScreen'
import { RouteScreen } from './screens/RouteScreen'
import { SettingsScreen } from './screens/SettingsScreen'

function Shell(): React.JSX.Element {
  const bca = useBca()
  const [screen, setScreen] = useState<ScreenId>('manifest')
  const shipName = bca.state?.shipName ?? null
  return (
    <div className="shell">
      <TopBand
        active={screen}
        log={bca.status?.log}
        ship={shipName}
        connected={bca.connected}
        stateError={bca.status?.stateError ?? null}
        warnings={bca.status?.warnings ?? []}
        onSelect={setScreen}
      />
      <main className="screen">
        {screen === 'manifest' ? (
          <ManifestScreen onOpenSettings={() => setScreen('settings')} />
        ) : screen === 'route' ? (
          <RouteScreen onOpenManifest={() => setScreen('manifest')} />
        ) : screen === 'calibrate' ? (
          <section className="panel placeholder" aria-label="CALIBRATE">
            <p className="label">CALIBRATION COMES NEXT</p>
            <button type="button" className="touch-target" onClick={() => setScreen('settings')}>
              BACK TO SETTINGS
            </button>
          </section>
        ) : screen === 'hold' ? (
          <HoldScreen />
        ) : (
          <SettingsScreen onCalibrate={() => setScreen('calibrate')} />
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
