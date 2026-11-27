import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { matchReadCandidates } from '@core/reader/normalize'
import type { ReadResult } from '@core/reader/types'
import { READ_ALREADY_APPLIED } from '@shared/protocol'
import { BcaProvider, useBca } from './BcaProvider'
import { loadedText, planFreight } from '@core/reader/freight/apply'
import { AutoAddBanner } from './components/AutoAddBanner'
import { FreightBanner, FreightReview } from './components/FreightReview'
import { planAutoApply } from './components/autoApply'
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
  const locationMap = useMemo(() => new Map(bca.locations.map((l) => [l.id, l])), [bca.locations])
  const autoAdd = bca.settings?.capture.autoAddClean === true
  /** reads this client has judged once: a read is auto-applied at most once, whatever snapshots follow */
  const judged = useRef(new Set<string>())
  /** the read being auto-applied: its review banner is held back until the server answers */
  const [autoApplying, setAutoApplying] = useState<string | null>(null)
  /** `own`: this client's batch applied it (another client's banner never offers a second UNDO) */
  const [added, setAdded] = useState<{ read: ReadResult; kind: 'added' | 'updated' | 'loaded'; title: string; contractId: string; own: boolean } | null>(null)
  const { sendBatch } = bca
  // a layout effect: a read about to be auto-applied never flashes its review banner
  useLayoutEffect(() => {
    if (!read || !bca.state || judged.current.has(read.id)) return
    judged.current.add(read.id)
    if (!autoAdd) return
    // a clean freight terminal read records its pickups as SCU HERE? CONFIRM would (Polish 2 §4.5)
    if (read.freight) {
      const freight = planFreight(read, bca.state, bca.plan, {})
      if (!freight.clean) return
      setAutoApplying(read.id)
      sendBatch(freight.commands, read.id)
        .then(
          (ack) => {
            const contractId = freight.rows[0]!.contractId!
            if (ack.ok || ack.error === READ_ALREADY_APPLIED) setAdded({ read, kind: 'loaded', title: loadedText(freight), contractId, own: ack.ok })
          },
          () => undefined
        )
        .finally(() => setAutoApplying((id) => (id === read.id ? null : id)))
      return
    }
    const plan = planAutoApply(read, bca.state, locationMap, new Date().toISOString())
    if (!plan.ok) return
    setAutoApplying(read.id)
    sendBatch(plan.commands, read.id)
      .then(
        (ack) => {
          // another client added the same clean read first: it sent these same commands, and only it may undo them
          if (ack.ok || ack.error === READ_ALREADY_APPLIED) setAdded({ read, kind: plan.kind, title: plan.title, contractId: plan.contractId, own: ack.ok })
        },
        () => undefined
      )
      .finally(() => setAutoApplying((id) => (id === read.id ? null : id)))
  }, [read, bca.state, bca.plan, autoAdd, locationMap, sendBatch])
  // matched against the contracts as they are now: the log may have created or ended one since the read
  const candidates = read && bca.state && !read.freight ? matchReadCandidates(read.fields, bca.state) : []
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
      {added && (
        <AutoAddBanner
          key={added.read.id}
          kind={added.kind}
          title={added.title}
          onOpen={() => bca.openContractDetail(added.contractId)}
          // only while this apply is still the latest user action on the PC
          onUndo={
            added.own && bca.undoableRead === added.read.id
              ? async () => {
                  await bca.undo(added.read.id)
                  // the read comes back here, to review it instead
                  bca.restoreRead(added.read)
                }
              : undefined
          }
          onDismiss={() => setAdded((a) => (a?.read.id === added.read.id ? null : a))}
        />
      )}
      {read?.freight && autoApplying !== read.id && added?.read.id !== read.id && (
        <FreightBanner
          read={read}
          onReview={() => setReviewing(true)}
          onDismiss={() => {
            closeReview()
            bca.dismissRead()
          }}
        />
      )}
      {read && !read.freight && autoApplying !== read.id && added?.read.id !== read.id && (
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
        ) : screen === 'calibrate-freight' ? (
          <CalibrateScreen target="freight" onBack={() => setScreen('settings')} />
        ) : screen === 'holo-calibrate' && bca.local ? (
          <HoloCalibrateScreen onBack={() => setScreen('settings')} />
        ) : screen === 'hold' ? (
          <HoldScreen notice={holdNotice} />
        ) : (
          <SettingsScreen
            onCalibrate={() => setScreen('calibrate')}
            onCalibrateFreight={() => setScreen('calibrate-freight')}
            onCalibrateHologram={() => setScreen('holo-calibrate')} focusShip={shipFocus} />
        )}
      </main>
      {bca.contractDetailId && <ContractDetail key={bca.contractDetailId} contractId={bca.contractDetailId} onClose={bca.closeContractDetail} track={panel.track} />}
      {reviewing && read?.freight && <FreightReview key={read.id} read={read} onClose={closeReview} />}
      {reviewing && read && !read.freight && hasReadData(read) && <ReadReview key={read.id} read={read} onClose={closeReview} />}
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
