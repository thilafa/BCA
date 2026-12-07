import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReadResult } from '@core/reader/types'
import type { FlightContext } from '@shared/telemetry'
import { READ_ALREADY_APPLIED } from '@shared/protocol'
import { BcaProvider, useBca } from './BcaProvider'
import { loadedText, planFreight } from '@core/reader/freight/apply'
import { AddContract } from './components/AddContract'
import { AutoAddBanner } from './components/AutoAddBanner'
import { ErrorBanner } from './components/banners'
import { CaptureShutter } from './components/CaptureShutter'
import { FreightBanner, FreightReview } from './components/FreightReview'
import { planAutoApply } from './components/autoApply'
import { ReadBanner } from './components/ReadBanner'
import type { StatusSnapshot } from './components/StatusChips'
import { ContractDetail } from './components/manifest/ContractDetail'
import { ReadReview } from './components/ReadReview'
import { ScuHereDraftsProvider } from './components/hold/scuHereDrafts'
import { hasReadData, readChoice } from './components/readModel'
import { messageOf } from './components/manifest/manifestModel'
import { NoticeText } from './components/manifest/NoticeText'
import { useRecalcNotice } from './components/manifest/useRecalcNotice'
import { UpdateBanner } from './components/UpdateBanner'
import { GuideDialog } from './guide/GuideDialog'
import { shouldAutoOpen, type GuideTarget, type SettingsSection } from './guide/guideModel'
import { BcaKey } from './nav/BcaKey'
import { CargoStrip } from './nav/CargoStrip'
import { Menu, useMenuHotkey } from './nav/Menu'
import { CALIBRATE_LABEL, initialView, isModuleView, keyLight, loadNav, saveNav, viewLabel, type HudContext, type NavMemory, type ViewId } from './nav/nav'
import { thisScreenKind } from './nav/screenKind'
import { ViewStrip } from './nav/ViewStrip'
import { CalibrateScreen } from './screens/CalibrateScreen'
import { ConnectionsScreen } from './screens/ConnectionsScreen'
import { FlightScreen } from './screens/FlightScreen'
import { HoldScreen } from './screens/HoldScreen'
import { HoloCalibrateScreen } from './screens/HoloCalibrateScreen'
import { HomeScreen } from './screens/HomeScreen'
import { ManifestScreen } from './screens/ManifestScreen'
import { RouteScreen } from './screens/RouteScreen'
import { SettingsScreen } from './screens/SettingsScreen'

/** a calibration screen, reached from Settings (and a failed read's CALIBRATE); it shows under the Settings view */
type Calibrating = 'contract' | 'freight' | 'hologram'

type NavState = NavMemory & { current: ViewId }

/** this screen's navigation, kept in its own browser storage (never shared with other screens, spec §4) */
function useNavMemory(): {
  nav: NavState
  go: (v: ViewId, hudContext?: HudContext) => void
  setStart: (v: ViewId) => void
  pressHud: (c: FlightContext) => void
} {
  const [nav, setNav] = useState<NavState>(() => {
    const stored = loadNav()
    const current = initialView(stored)
    return { ...stored, current, lastModule: isModuleView(current) ? current : stored.lastModule }
  })
  useEffect(() => saveNav(nav), [nav])
  const go = useCallback((v: ViewId, hudContext?: HudContext): void => {
    setNav((n) => ({
      ...n,
      current: v,
      hudContext: hudContext ?? n.hudContext,
      lastCargo: v.startsWith('cargo/') ? v : n.lastCargo,
      lastModule: isModuleView(v) ? v : n.lastModule
    }))
  }, [])
  /** Home's OPEN THIS AT START ON THIS SCREEN */
  const setStart = useCallback((v: ViewId): void => setNav((n) => ({ ...n, start: v })), [])
  // the strip's SHIP / ON FOOT: pins it, or goes back to automatic when it is the pinned one
  const pressHud = useCallback((c: FlightContext): void => setNav((n) => ({ ...n, hudContext: n.hudContext === c ? null : c })), [])
  return { nav, go, setStart, pressHud }
}

function Shell(): React.JSX.Element {
  const bca = useBca()
  const { nav, go, setStart, pressHud } = useNavMemory()
  const view = nav.current
  const [calibrating, setCalibrating] = useState<Calibrating | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  useMenuHotkey(menuOpen, setMenuOpen)
  const closeMenu = useCallback(() => setMenuOpen(false), [])
  /** the HUD's shown context while it is on screen: the menu lights it, pinned or automatic */
  const [hudShown, setHudShown] = useState<FlightContext | null>(null)
  useEffect(() => {
    if (view !== 'hud') setHudShown(null)
  }, [view])
  /** the HUD's context as this screen shows it: what the menu lights and what Connections lists */
  const hudNow = view === 'hud' ? (hudShown ?? nav.hudContext) : nav.hudContext
  // Connections: the PC hears what this screen shows on open and on every change (it never sets it, spec §9)
  const { setScreenView, local } = bca
  useEffect(() => {
    setScreenView({ kind: thisScreenKind(local), view, hud: view === 'hud' ? hudNow : null })
  }, [setScreenView, local, view, hudNow])
  /** counts the trips to Home: each one starts Home afresh (HOME from the menu while on Home closes the HUD picker) */
  const [homeVisit, setHomeVisit] = useState(0)
  const goView = (v: ViewId, hudContext?: HudContext): void => {
    setCalibrating(null)
    if (v === 'home') setHomeVisit((n) => n + 1)
    go(v, hudContext)
  }
  const calibrate = (c: Calibrating): void => {
    go('settings')
    setCalibrating(c)
  }
  const shipName = bca.state?.shipName ?? null
  /**
   * a request for Settings to scroll a section into view (SHIP also focuses its search): `n` counts the requests, so
   * each one acts, also when Settings is already open. The ship chip and the guide's GO make them.
   */
  const [settingsFocus, setSettingsFocus] = useState<{ section: SettingsSection; n: number } | undefined>(undefined)
  const openSettingsAt = (section: SettingsSection): void => {
    goView('settings')
    setSettingsFocus((f) => ({ section, n: (f?.n ?? 0) + 1 }))
  }
  const openShip = (): void => openSettingsAt('SHIP')
  // a request is for one visit: Settings opened again later (from the menu, back from CALIBRATE) starts at its top
  useEffect(() => {
    if (view !== 'settings' || calibrating !== null) setSettingsFocus(undefined)
  }, [view, calibrating])
  const [guideOpen, setGuideOpen] = useState(false)
  /** the guide opens by itself at most once per page load: decided on the first snapshot with state and settings */
  const autoDecided = useRef(false)
  const { state: bcaState, settings: bcaSettings, updateSettings } = bca
  useEffect(() => {
    if (autoDecided.current || !bcaState || !bcaSettings) return
    autoDecided.current = true
    if (!shouldAutoOpen(bcaState, bcaSettings)) return
    setGuideOpen(true)
    // the first open only, on every client: a failed save shows it again on the next load, nothing more
    updateSettings({ guideShown: true }).catch(() => undefined)
  }, [bcaState, bcaSettings, updateSettings])
  const closeGuide = (): void => setGuideOpen(false)
  const guideGo = (t: GuideTarget): void => {
    setGuideOpen(false)
    if (t.view === 'settings') openSettingsAt(t.section)
    else goView(t.view)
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

  /** + CONTRACT's chooser is open (the CARGO strip's and the Manifest's: one chooser, spec §7a) */
  const [addingContract, setAddingContract] = useState(false)
  const openAddContract = useCallback(() => setAddingContract(true), [])
  const closeAddContract = useCallback(() => setAddingContract(false), [])
  /** + CONTRACT › CAPTURE SCREEN: what the top band's SCAN did, a read of the game screen on the PC */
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
  const ownRead = bca.ownRead
  const locationMap = useMemo(() => new Map(bca.locations.map((l) => [l.id, l])), [bca.locations])
  const placeNames = useMemo(() => bca.locations.map((l) => l.name), [bca.locations])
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
    // a CAPTURE on one contract's banner is applied when clean whatever AUTO-ADD CLEAN SCANS says (CF-R7), by the
    // client that asked only, so its UNDO is there; other clients just see the change (CF-R16)
    if (read.target) {
      if (read.target.mode !== 'apply' || ownRead !== read.id) return
    } else if (!autoAdd) return
    // a clean freight terminal read records its pickups as SCU HERE? CONFIRM would (Polish 2 §4.5); one a contract's
    // CAPTURE brought is not what the owner asked for, so it waits for the review (CF-R19)
    if (read.freight) {
      if (read.target) return
      const freight = planFreight(read, bca.state, bca.plan, placeNames)
      if (!freight.clean) return
      setAutoApplying(read.id)
      sendBatch(freight.commands, read.id, { auto: true })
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
  }, [read, ownRead, bca.state, bca.plan, autoAdd, locationMap, placeNames, sendBatch])
  /**
   * whether an apply CAPTURE was clean when it arrived, decided once per read id as `judged` is: the store broadcasts
   * the snapshot of its apply before read.applied, and against that there is nothing left to apply
   */
  const cleanOnArrival = useRef<{ id: string; clean: boolean } | null>(null)
  /** a clean CAPTURE another device asked for: that device applies it, so this one shows no banner meanwhile (CF-R16) */
  const appliedElsewhere = useMemo(() => {
    if (read === null || read.target?.mode !== 'apply' || ownRead === read.id || read.freight || bca.state === null) return false
    if (cleanOnArrival.current?.id !== read.id) {
      cleanOnArrival.current = { id: read.id, clean: planAutoApply(read, bca.state, locationMap, new Date().toISOString()).ok }
    }
    return cleanOnArrival.current.clean
  }, [read, ownRead, bca.state, locationMap])
  // matched against the contracts as they are now: the log may have created or ended one since the read. What REVIEW
  // goes to (CF-R1 to CF-R4): an active contract, several to pick from, an ended one of the title, or a new one
  const choice = read && bca.state && !read.freight ? readChoice(read, bca.state) : null
  const matchedTitle = choice?.kind === 'contract' ? (bca.state?.contracts[choice.id]?.title ?? null) : null
  const endedContract = choice?.kind === 'restore' ? bca.state?.contracts[choice.id] : choice?.kind === 'completed' ? bca.state?.contracts[choice.ids[0]!] : undefined
  const closeReview = (): void => setReviewing(false)
  const log = bca.status?.log
  /** what the top band showed, now in the BCA menu; the key's dot sums it up */
  const chips: StatusSnapshot = {
    log,
    ship: shipName,
    connected: bca.connected,
    stateError: bca.status?.stateError ?? null,
    warnings: bca.status?.warnings ?? [],
    offGrid: bca.plan !== null && (bca.plan.offGridScu > 0 || bca.plan.hold.initial.offGrid.length > 0),
    update: bca.status?.update ?? null,
    telemetry: bca.flight?.telemetry ?? null
  }
  const light = keyLight({
    connected: chips.connected,
    logOk: log ? log.connected : null,
    stateError: chips.stateError !== null,
    telemetry: chips.telemetry?.state ?? null,
    telemetryOn: bca.settings?.flight.telemetry === true,
    updateReady: chips.update?.state === 'ready',
    warnings: chips.warnings.length,
    offGrid: chips.offGrid
  })
  const navKey = <BcaKey light={light} onOpen={() => setMenuOpen(true)} />
  return (
    <div className="shell">
      <CaptureShutter />
      {bca.status?.update.state === 'ready' && dismissedUpdate?.version !== bca.status.update.version && (
        <UpdateBanner
          version={bca.status.update.version}
          statusError={bca.status.update.error}
          onRestart={bca.local ? () => bca.installUpdate() : undefined}
          onDismiss={() => setDismissedUpdate({ version: bca.status?.update.version ?? null })}
        />
      )}
      <ErrorBanner text={scanError} onDismiss={() => setScanError(null)} />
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
      {read && !read.freight && !appliedElsewhere && autoApplying !== read.id && added?.read.id !== read.id && (
        <ReadBanner
          read={read}
          matchedTitle={matchedTitle}
          choices={choice?.kind === 'pick' ? choice.candidates.length : 0}
          ended={endedContract ? { title: endedContract.title, status: endedContract.status } : null}
          onReview={() => setReviewing(true)}
          onCalibrate={bca.local ? () => calibrate('contract') : undefined}
          onDismiss={() => {
            closeReview()
            bca.dismissRead()
          }}
        />
      )}
      {view.startsWith('cargo/') ? (
        <CargoStrip navKey={navKey} view={view} onGo={goView} onAddContract={openAddContract} />
      ) : (
        view !== 'hud' && <ViewStrip navKey={navKey} label={calibrating !== null ? CALIBRATE_LABEL : viewLabel(view, nav.hudContext)} />
      )}
      <main className={view === 'hud' ? 'screen screen-fixed screen-hud' : view === 'home' ? 'screen screen-home' : view === 'connections' ? 'screen screen-connections' : view === 'cargo/route' || view === 'cargo/hold' ? 'screen screen-fixed' : 'screen'}>
        {view === 'cargo/manifest' ? (
          <ManifestScreen onOpenSettings={() => goView('settings')} onAddContract={openAddContract} />
        ) : view === 'cargo/route' ? (
          // STOP DONE and SCU HERE? stay on the Route screen (its STOP DONE panel, Polish 3); the Hold opens on the next stop
          <RouteScreen onOpenManifest={() => goView('cargo/manifest')} />
        ) : view === 'cargo/hold' ? (
          <HoldScreen />
        ) : view === 'hud' ? (
          <FlightScreen navKey={navKey} context={nav.hudContext} onContext={pressHud} onShown={setHudShown} />
        ) : view === 'home' ? (
          <HomeScreen
            key={homeVisit}
            nav={nav}
            onOpen={(v, { hudContext, asStart }) => {
              goView(v, hudContext)
              if (asStart) setStart(v)
            }}
            onSetUp={() => setGuideOpen(true)}
          />
        ) : view === 'connections' ? (
          <ConnectionsScreen onPair={() => openSettingsAt('SECOND SCREEN')} />
        ) : calibrating === 'contract' ? (
          <CalibrateScreen onBack={() => setCalibrating(null)} />
        ) : calibrating === 'freight' ? (
          <CalibrateScreen target="freight" onBack={() => setCalibrating(null)} />
        ) : calibrating === 'hologram' && bca.local ? (
          <HoloCalibrateScreen onBack={() => setCalibrating(null)} />
        ) : (
          <SettingsScreen
            onCalibrate={() => calibrate('contract')}
            onCalibrateFreight={() => calibrate('freight')}
            onCalibrateHologram={() => calibrate('hologram')}
            focus={settingsFocus}
          />
        )}
      </main>
      <Menu
        open={menuOpen}
        onClose={closeMenu}
        current={view}
        hudContext={hudNow}
        status={chips}
        onGo={goView}
        onGuide={() => setGuideOpen(true)}
        onShip={openShip}
      />
      {bca.contractDetailId && <ContractDetail key={bca.contractDetailId} contractId={bca.contractDetailId} onClose={bca.closeContractDetail} track={panel.track} />}
      {addingContract && <AddContract onClose={closeAddContract} onCapture={() => void scan().then(closeAddContract)} capturing={scanning} connected={bca.connected} track={panel.track} />}
      {reviewing && read?.freight && <FreightReview key={read.id} read={read} onClose={closeReview} />}
      {reviewing && read && !read.freight && hasReadData(read) && <ReadReview key={read.id} read={read} onClose={closeReview} />}
      {guideOpen && <GuideDialog onClose={closeGuide} onGo={guideGo} />}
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
