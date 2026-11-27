import { useRef, useState } from 'react'
import { matchReadCandidates } from '@core/reader/normalize'
import { BcaProvider, useBca } from './BcaProvider'
import { ReadBanner } from './components/ReadBanner'
import { ContractDetail } from './components/manifest/ContractDetail'
import { ReadReview } from './components/ReadReview'
import { ENTER_SCU_HERE } from './components/hold/holdModel'
import { ScuHereDraftsProvider } from './components/hold/scuHereDrafts'
import { hasReadData } from './components/readModel'
import { messageOf } from './components/manifest/manifestModel'
import { NoticeText } from './components/manifest/NoticeText'
import { useRecalcNotice } from './components/manifest/useRecalcNotice'
import { UpdateBanner } from './components/UpdateBanner'
import { TopBand, type ScreenId } from './components/TopBand'
import { CalibrateScreen } from './screens/CalibrateScreen'
import { HoldScreen } from './screens/HoldScreen'
import { HoloCalibrateScreen } from './screens/HoloCalibrateScreen'
import { ManifestScreen } from './screens/ManifestScreen'
import { RouteScreen } from './screens/RouteScreen'
import { SettingsScreen } from './screens/SettingsScreen'

function Shell(): React.JSX.Element {
  const bca = useBca()
  const [screen, setScreenNow] = useState<ScreenId>('manifest')
  /** the notice the Hold screen opens with when a STOP button sent the owner there (MP-R27) */
  const [holdNotice, setHoldNotice] = useState<string | null>(null)
  const setScreen = (next: ScreenId): void => {
    setHoldNotice(null)
    setScreenNow(next)
  }
  const shipName = bca.state?.shipName ?? null
  /** counts ship chip clicks: each one has Settings scroll to SHIP and focus its search, also when already open */
  const [shipFocus, setShipFocus] = useState(0)
  const openShip = (): void => {
    setScreen('settings')
    setShipFocus((n) => n + 1)
  }
  const [scanning, setScanning] = useState(false)
  const [scanError, setScanError] = useState<string | null>(null)
  const [reviewing, setReviewing] = useState(false)
  /** the update whose banner the owner closed: a newer one shows it again (a tablet stays open across PC restarts) */
  const [dismissedUpdate, setDismissedUpdate] = useState<{ version: string | null } | null>(null)
  /** the route-change notice of an APPLY from the contract panel (screens keep their own for theirs) */
  const panel = useRecalcNotice(bca.plan)
  const readId = useRef<string | null>(null)
  readId.current = bca.read?.id ?? null

  const scan = async (): Promise<void> => {
    const before = readId.current
    setScanning(true)
    setScanError(null)
    try {
      const ack = await bca.readNow()
      // a failed read normally arrives as a result with its own banner; only an ack alone has to be shown
      if (!ack.ok && readId.current === before) setScanError(ack.error ?? 'READ FAILED')
    } catch (e) {
      setScanError(messageOf(e))
    } finally {
      setScanning(false)
    }
  }
  const read = bca.read
  // matched against the contracts as they are now: the log may have created or ended one since the read
  const candidates = read && bca.state ? matchReadCandidates(read.fields, bca.state) : []
  const matchedTitle = candidates.length === 1 ? (bca.state?.contracts[candidates[0]!]?.title ?? null) : null
  const closeReview = (): void => setReviewing(false)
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
        onShip={openShip}
        onScan={() => void scan()}
        scanning={scanning}
        update={bca.status?.update ?? null}
        offGrid={bca.plan !== null && (bca.plan.offGridScu > 0 || bca.plan.hold.initial.offGrid.length > 0)}
      />
      {bca.status?.update.state === 'ready' && dismissedUpdate?.version !== bca.status.update.version && (
        <UpdateBanner
          version={bca.status.update.version}
          statusError={bca.status.update.error}
          onRestart={bca.local ? () => bca.installUpdate() : undefined}
          onDismiss={() => setDismissedUpdate({ version: bca.status?.update.version ?? null })}
        />
      )}
      {scanError && (
        <div className="banner red" role="alert">
          <span>{scanError}</span>
          <button type="button" className="touch-target" onClick={() => setScanError(null)}>
            DISMISS
          </button>
        </div>
      )}
      {panel.notice && (
        <div className="banner notice" role="status">
          <span>
            <NoticeText text={panel.notice} />
          </span>
          <button type="button" className="touch-target" aria-label="Dismiss notice" onClick={panel.dismiss}>
            ✕
          </button>
        </div>
      )}
      {read && (
        <ReadBanner
          read={read}
          matchedTitle={matchedTitle}
          choices={candidates.length}
          onReview={() => setReviewing(true)}
          onCalibrate={bca.local ? () => setScreen('calibrate') : undefined}
          onDismiss={() => {
            closeReview()
            bca.dismissRead()
          }}
        />
      )}
      <main className={screen === 'route' || screen === 'hold' ? 'screen screen-fixed' : 'screen'}>
        {screen === 'manifest' ? (
          <ManifestScreen onOpenSettings={() => setScreen('settings')} />
        ) : screen === 'route' ? (
          <RouteScreen
            onOpenManifest={() => setScreen('manifest')}
            onEnterScuHere={() => {
              setScreenNow('hold')
              setHoldNotice(ENTER_SCU_HERE)
            }}
          />
        ) : screen === 'calibrate' ? (
          <CalibrateScreen onBack={() => setScreen('settings')} />
        ) : screen === 'holo-calibrate' && bca.local ? (
          <HoloCalibrateScreen onBack={() => setScreen('settings')} />
        ) : screen === 'hold' ? (
          <HoldScreen notice={holdNotice} />
        ) : (
          <SettingsScreen onCalibrate={() => setScreen('calibrate')} onCalibrateHologram={() => setScreen('holo-calibrate')} focusShip={shipFocus} />
        )}
      </main>
      {bca.contractDetailId && <ContractDetail key={bca.contractDetailId} contractId={bca.contractDetailId} onClose={bca.closeContractDetail} track={panel.track} />}
      {reviewing && read && hasReadData(read) && <ReadReview key={read.id} read={read} onClose={closeReview} />}
    </div>
  )
}

/** the typed SCU HERE? amounts, shared by every screen (MP-R27) */
function SharedDrafts({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <ScuHereDraftsProvider state={useBca().state}>{children}</ScuHereDraftsProvider>
}

export function App(): React.JSX.Element {
  return (
    <BcaProvider>
      <SharedDrafts>
        <Shell />
      </SharedDrafts>
    </BcaProvider>
  )
}
