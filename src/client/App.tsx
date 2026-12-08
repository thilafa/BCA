import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PastStopRef, PastStopView } from '@core/model/pastStops'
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
import { ServerDownBanner, useServerDown } from './components/ServerDownBanner'
import { hasReadData, readChoice } from './components/readModel'
import { messageOf } from './components/manifest/manifestModel'
import { NoticeText } from './components/manifest/NoticeText'
import { useRecalcNotice } from './components/manifest/useRecalcNotice'
import { useHttpsUpgrade } from './httpsProbe'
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
  // the strip's SHIP / ON FOOT: pins it, or goes back to automatic when it is the pinned one
  const pressHud = useCallback((c: FlightContext): void => setNav((n) => ({ ...n, hudContext: n.hudContext === c ? null : c })), [])
  return { nav, go, pressHud }
}

/** SCAN is held at most this long when no capture shows up in the read queue: it never stays stuck */
export const SCAN_RELEASE_MS = 15_000

function Shell(): React.JSX.Element {
  const bca = useBca()
  /** CC §4: the link to BCA stayed lost: a persistent banner, and the screen, its banners and dialogs inert meanwhile */
  const serverDown = useServerDown(bca.connected)
  useHttpsUpgrade({ local: bca.local, httpsOn: bca.status?.lanHttps?.state === 'on' })
  const { nav, go, pressHud } = useNavMemory()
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
  // SHOW IN HOLD on a done stop (past stops §5.3): the Hold lights its boxes; per device, and only for that visit. Held
  // by identity: the Hold reads the stop live, so later snapshots (a delivery, UNDO) update or end it
  const [pastStop, setPastStop] = useState<PastStopRef | null>(null)
  const showInHold = (stop: PastStopView): void => {
    setPastStop({ index: stop.index, at: stop.at })
    goView('cargo/hold')
  }
  useEffect(() => {
    if (view !== 'cargo/hold') setPastStop(null)
  }, [view])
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
  /** the read whose review is open, by id: a read arriving meanwhile never takes it over */
  const [reviewing, setReviewing] = useState<string | null>(null)
  /** the update whose banner the owner closed: a newer one shows it again (a tablet stays open across PC restarts) */
  const [dismissedUpdate, setDismissedUpdate] = useState<{ version: string | null } | null>(null)
  /** the route-change notice of an APPLY from the contract panel (screens keep their own for theirs) */
  const panel = useRecalcNotice(bca.plan)
  /** the newest read waiting: a SCAN whose read arrived changed it */
  const readId = useRef<string | null>(null)
  readId.current = bca.reads.at(-1)?.id ?? null

  /** + CONTRACT's chooser is open (the CARGO strip's and the Manifest's: one chooser, spec §7a) */
  const [addingContract, setAddingContract] = useState(false)
  /**
   * counts the chooser's closings: from one closing to the next is one session (one open chooser), so a capture closes
   * only the chooser it was pressed in
   */
  const chooserSession = useRef(0)
  const openAddContract = useCallback(() => setAddingContract(true), [])
  const closeAddContract = useCallback(() => {
    chooserSession.current++
    setAddingContract(false)
  }, [])
  /**
   * + CONTRACT › CAPTURE SCREEN (what the top band's SCAN did, a read of the game screen on the PC) captures at once
   * and its read arrives later through the reads queue (spec §3): CAPTURE SCREEN is held only until the read queue
   * shows a capture taken, failed or refused after the press, or SCAN_RELEASE_MS at most. The chooser closes then
   */
  const queueMark = (q: typeof bca.readQueue): string => `${q?.capturedAt ?? ''}|${q?.failed?.at ?? ''}|${q?.fullAt ?? ''}`
  const markAtPress = useRef('')
  const press = useRef(0)
  const queueNow = queueMark(bca.readQueue)
  useEffect(() => {
    if (scanning && queueNow !== markAtPress.current) setScanning(false)
  }, [scanning, queueNow])
  useEffect(() => {
    if (!scanning) return
    const t = setTimeout(() => setScanning(false), SCAN_RELEASE_MS)
    return () => clearTimeout(t)
  }, [scanning])
  /**
   * the chooser session in which CAPTURE SCREEN was pressed: that chooser closes once the shot is taken (the read
   * arrives later). A chooser closed and opened again meanwhile is another session and stays open, its CAPTURE SCREEN
   * busy until the release (owner ruling 2026-12-07, review L4)
   */
  const capturingIn = useRef<number | null>(null)
  useEffect(() => {
    if (scanning || capturingIn.current === null) return
    const session = capturingIn.current
    capturingIn.current = null
    if (session === chooserSession.current) closeAddContract()
  }, [scanning, closeAddContract])
  const scan = async (): Promise<void> => {
    const before = readId.current
    const mine = ++press.current
    markAtPress.current = queueNow
    setScanning(true)
    setScanError(null)
    try {
      const ack = await bca.readNow()
      // a failed read normally arrives as a result with its own banner; only an ack alone has to be shown
      if (!ack.ok && readId.current === before) setScanError(ack.error ?? 'READ FAILED')
    } catch (e) {
      setScanError(messageOf(e))
    } finally {
      // a later press holds the button for its own shot
      if (press.current === mine) setScanning(false)
    }
  }
  const reads = bca.reads
  const ownRead = bca.ownRead
  const locationMap = useMemo(() => new Map(bca.locations.map((l) => [l.id, l])), [bca.locations])
  const placeNames = useMemo(() => bca.locations.map((l) => l.name), [bca.locations])
  const autoAdd = bca.settings?.capture.autoAddClean === true
  /** reads this client has judged once: a read is auto-applied at most once, whatever snapshots follow */
  const judged = useRef(new Set<string>())
  /** the reads being auto-applied: their review banners are held back until the server answers */
  const [autoApplying, setAutoApplying] = useState<ReadonlySet<string>>(() => new Set())
  const applyingDone = (id: string): void =>
    setAutoApplying((s) => {
      const next = new Set(s)
      next.delete(id)
      return next
    })
  /** `own`: this client's batch applied it (another client's banner never offers a second UNDO) */
  const [added, setAdded] = useState<{ read: ReadResult; kind: 'added' | 'updated' | 'loaded' | 'redirected'; title: string; contractId: string; own: boolean } | null>(null)
  /**
   * whether an apply CAPTURE another device asked for was clean when it arrived, decided once per read id as `judged`
   * is: the store broadcasts the snapshot of its apply before read.applied, and against that there is nothing left to
   * apply. That device applies it, so this one shows no banner meanwhile (CF-R16)
   */
  const cleanOnArrival = useRef(new Map<string, 'target' | 'redirected' | 'no'>())
  const appliedElsewhere = (r: ReadResult): boolean => {
    if (r.target?.mode !== 'apply' || ownRead === r.id || r.freight || bca.state === null) return false
    let clean = cleanOnArrival.current.get(r.id)
    if (clean === undefined) {
      const p = planAutoApply(r, bca.state, locationMap, new Date().toISOString())
      clean = p.ok ? (p.redirectedFrom === undefined ? 'target' : 'redirected') : 'no'
      cleanOnArrival.current.set(r.id, clean)
    }
    // a read that went to another contract is applied there only with AUTO-ADD on (RVF-R3): off, it waits in its
    // banner on the device that asked, and here too (RVF-R9)
    return clean === 'target' || (clean === 'redirected' && autoAdd)
  }
  const { sendBatch, showRead } = bca
  /**
   * Auto-applies one read when its rules allow (unchanged from a single read); true when its apply started. A CAPTURE
   * on one contract's banner is applied when clean whatever AUTO-ADD CLEAN SCANS says (CF-R7), by the client that
   * asked only, so its UNDO is there; other clients just see the change (CF-R16)
   */
  const autoApply = (read: ReadResult, state: NonNullable<typeof bca.state>): boolean => {
    if (read.target) {
      if (read.target.mode !== 'apply' || ownRead !== read.id) return false
    } else if (!autoAdd) return false
    const started = (): void => setAutoApplying((s) => new Set(s).add(read.id))
    // a clean freight terminal read records its pickups as SCU HERE? CONFIRM would (Polish 2 §4.5); one a contract's
    // CAPTURE brought is not what the owner asked for, so it waits for the review (CF-R19)
    if (read.freight) {
      if (read.target) return false
      const freight = planFreight(read, state, bca.plan, placeNames)
      if (!freight.clean) return false
      started()
      sendBatch(freight.commands, read.id, { auto: true })
        .then(
          (ack) => {
            const contractId = freight.rows[0]!.contractId!
            if (ack.ok || ack.error === READ_ALREADY_APPLIED) setAdded({ read, kind: 'loaded', title: loadedText(freight), contractId, own: ack.ok })
          },
          () => undefined
        )
        .finally(() => applyingDone(read.id))
      return true
    }
    const plan = planAutoApply(read, state, locationMap, new Date().toISOString())
    if (!plan.ok) return false
    // a CAPTURE whose read went to another contract follows the untargeted rules there, AUTO-ADD included (RVF-R3)
    if (plan.redirectedFrom !== undefined && !autoAdd) return false
    started()
    sendBatch(plan.commands, read.id)
      .then(
        (ack) => {
          // another client added the same clean read first: it sent these same commands, and only it may undo them
          const kind = plan.redirectedFrom !== undefined ? 'redirected' : plan.kind
          if (ack.ok || ack.error === READ_ALREADY_APPLIED) setAdded({ read, kind, title: plan.title, contractId: plan.contractId, own: ack.ok })
        },
        () => undefined
      )
      .finally(() => applyingDone(read.id))
    return true
  }
  // a layout effect: a read about to be auto-applied never flashes its review banner. Every read is judged as it
  // arrives; one left for the owner goes on show, so a clean read never takes the view from the one being reviewed
  useLayoutEffect(() => {
    const state = bca.state
    if (!state) return
    for (const r of reads) {
      if (judged.current.has(r.id)) continue
      judged.current.add(r.id)
      if (!autoApply(r, state) && !appliedElsewhere(r)) showRead(r.id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- autoApply and appliedElsewhere read this render's values
  }, [reads, ownRead, bca.state, bca.plan, autoAdd, locationMap, placeNames, sendBatch, showRead])
  /** the reads waiting for the owner, oldest first: not one being auto-applied, just added, or applied by another device */
  const waiting = reads.filter((r) => !autoApplying.has(r.id) && added?.read.id !== r.id && !appliedElsewhere(r))
  const read = waiting.find((r) => r.id === bca.read?.id) ?? waiting.at(-1) ?? null
  const at = read ? waiting.indexOf(read) : -1
  const prev = waiting[at - 1]
  const next = waiting[at + 1]
  const queue = read ? { at: at + 1, of: waiting.length, onPrev: prev && (() => showRead(prev.id)), onNext: next && (() => showRead(next.id)) } : undefined
  // matched against the contracts as they are now: the log may have created or ended one since the read. What REVIEW
  // goes to (CF-R1 to CF-R4): an active contract, several to pick from, an ended one of the title, or a new one
  const choice = read && bca.state && !read.freight ? readChoice(read, bca.state) : null
  const matchedTitle = choice?.kind === 'contract' ? (bca.state?.contracts[choice.id]?.title ?? null) : null
  const endedContract = choice?.kind === 'restore' ? bca.state?.contracts[choice.id] : choice?.kind === 'completed' ? bca.state?.contracts[choice.ids[0]!] : undefined
  const review = reviewing === null ? undefined : reads.find((r) => r.id === reviewing)
  const closeReview = (): void => setReviewing(null)
  /** DISCARD / DISMISS of the read on show: its review closes with it */
  const discard = (id: string): void => {
    setReviewing((r) => (r === id ? null : r))
    bca.dismissRead(id)
  }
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
    telemetry: bca.flight?.telemetry ?? null,
    // what the PC's reader is doing (spec §3), the top band's chip now in the menu: the chip and the key read its line
    // themselves, each ticking on its own, so this shell never re-renders every second for it (review L3)
    readQueue: bca.readQueue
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
  const navKey = <BcaKey light={light} readQueue={bca.readQueue} onOpen={() => setMenuOpen(true)} />
  return (
    <div className="shell">
      <CaptureShutter />
      {serverDown && <ServerDownBanner local={bca.local} refused={bca.refused} />}
      {/* display: contents; the banners below act on the server, so they wait while it is away */}
      <div className="shell-live" inert={serverDown}>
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
        {read?.freight && <FreightBanner read={read} queue={queue} onReview={() => setReviewing(read.id)} onDismiss={() => discard(read.id)} />}
        {read && !read.freight && (
          <ReadBanner
            read={read}
            matchedTitle={matchedTitle}
            choices={choice?.kind === 'pick' ? choice.candidates.length : 0}
            ended={endedContract ? { title: endedContract.title, status: endedContract.status } : null}
            queue={queue}
            onReview={() => setReviewing(read.id)}
            onCalibrate={bca.local ? () => calibrate('contract') : undefined}
            onDismiss={() => discard(read.id)}
          />
        )}
      </div>
      {view.startsWith('cargo/') ? (
        <CargoStrip navKey={navKey} view={view} onGo={goView} onAddContract={openAddContract} />
      ) : (
        view !== 'hud' && <ViewStrip navKey={navKey} label={calibrating !== null ? CALIBRATE_LABEL : viewLabel(view, nav.hudContext)} />
      )}
      <main inert={serverDown} className={view === 'hud' ? 'screen screen-fixed screen-hud' : view === 'home' ? 'screen screen-home' : view === 'connections' ? 'screen screen-connections' : view === 'cargo/route' || view === 'cargo/hold' ? 'screen screen-fixed' : 'screen'}>
        {view === 'cargo/manifest' ? (
          <ManifestScreen onOpenSettings={() => goView('settings')} onAddContract={openAddContract} />
        ) : view === 'cargo/route' ? (
          // STOP DONE and SCU HERE? stay on the Route screen (its STOP DONE panel, Polish 3); the Hold opens on the next stop
          <RouteScreen onOpenManifest={() => goView('cargo/manifest')} onShowInHold={showInHold} onAddContract={openAddContract} />
        ) : view === 'cargo/hold' ? (
          <HoldScreen pastStop={pastStop} onClearPastStop={() => setPastStop(null)} />
        ) : view === 'hud' ? (
          <FlightScreen navKey={navKey} context={nav.hudContext} onContext={pressHud} onShown={setHudShown} />
        ) : view === 'home' ? (
          <HomeScreen
            key={homeVisit}
            nav={nav}
            onOpen={(v, hudContext) => goView(v, hudContext)}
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
      <div className="shell-live" inert={serverDown}>
        {bca.contractDetailId && <ContractDetail key={bca.contractDetailId} contractId={bca.contractDetailId} onClose={bca.closeContractDetail} track={panel.track} />}
        {addingContract && (
          <AddContract
            onClose={closeAddContract}
            onCapture={() => {
              capturingIn.current = chooserSession.current
              void scan()
            }}
            capturing={scanning}
            connected={bca.connected}
            track={panel.track}
          />
        )}
        {review?.freight && <FreightReview key={review.id} read={review} onClose={closeReview} />}
        {review && !review.freight && hasReadData(review) && <ReadReview key={review.id} read={review} onClose={closeReview} />}
        {guideOpen && <GuideDialog onClose={closeGuide} onGo={guideGo} />}
      </div>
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
