import { useEffect, useMemo, useRef, useState } from 'react'
import { logHints, logNotes, type LogHint } from '@core/log/stopConfirm'
import { ALREADY_CONFIRMED, STOP_ALREADY_DONE } from '@core/model/commands'
import { commodityCodes } from '@core/model/commodityCodes'
import { livePastStopView, type PastStopRef, type PastStopView } from '@core/model/pastStops'
import { qtFor, routeQt } from '@core/plan/qt'
import { nextStopIndex } from '@core/plan/buildPlan'
import { stopDoneCommands, stopDoneRows } from '@core/plan/stopDone'
import { useBca } from '../BcaProvider'
import { ErrorBanner, useDismissed } from '../components/banners'
import { needsMaxBoxAtPickup } from '../components/ConfirmMaxBox'
import { useScuHereDrafts } from '../components/hold/scuHereDrafts'
import { RouteMap, useRouteMap } from '../components/map/RouteMap'
import { hasWebGL } from '../components/map/webgl'
import { activeContracts, messageOf } from '../components/manifest/manifestModel'
import { NoticeText } from '../components/manifest/NoticeText'
import { useRecalcNotice } from '../components/manifest/useRecalcNotice'
import { DoneStops } from '../components/route/DoneStops'
import { HoldTimeline } from '../components/route/HoldTimeline'
import { RouteHeader, RouteWarnings } from '../components/route/RouteHeader'
import { RouteMessages, SheetBackdrop } from '../components/route/RouteMessages'
import { leftOutCargo, logNoteText, reorderedLocationIds, unroutedObjectives } from '../components/route/routeModel'
import { StartRow } from '../components/route/StartRow'
import { NOTHING_TO_RECORD_HERE, StopDonePanel } from '../components/route/StopDonePanel'
import { StopList } from '../components/route/StopList'
import { DepartureCards, LeftAtLines, UndoButton, UndoNotice, useUndo } from '../components/route/StopAdvance'
import { finishedAlready, leftAtLines, openDepartures, type OpenDeparture } from '../components/route/stopAdvanceModel'
import { SystemChart } from '../components/route/SystemChart'

export interface RouteScreenProps {
  /** opens the MANIFEST screen (used by the NOT ROUTED banner) */
  onOpenManifest: () => void
  /** SHOW IN HOLD on an open done stop: the Hold lights the boxes loaded there (past stops §5.3) */
  onShowInHold?: (view: PastStopView) => void
  /** + CONTRACT in the empty side column: opens the same chooser as the CARGO strip's (route layout spec) */
  onAddContract?: () => void
}

const ignoreShowInHold = (): void => {}
/** under FINISH <STOP>? when a reorder opened it (SA-R19) */
export const REORDER_SCOPE = 'MOVING IT DOWN THE ROUTE · SKIP MOVES IT WITHOUT RECORDING'

/** the STOP DONE panel: the whole next stop or a GAME LOG line's part, opened on its summary or its ADJUST SCU list */
interface StopDoneOpen {
  scope: LogHint | null
  adjust: boolean
  /** the stop it was opened at: once another stop is next (done elsewhere), it is gone */
  at: string
  /** a departure card's stop (PARTIAL): that plan stop, which need not be next; absent: the next stop */
  index?: number
  /** a reorder that moves the next stop away (owner, 2026-12-08): SKIP applies it without recording; absent: none */
  pendingOrder?: string[]
  /** a YOU LEFT card's work as it was raised (SA-R24): only these rows */
  only?: string[]
}

export function RouteScreen({ onOpenManifest, onShowInHold = ignoreShowInHold, onAddContract }: RouteScreenProps): React.JSX.Element {
  const { state, plan, locations, bodies, ships, send, sendBatch, openContractDetail, status, undo, reopenable, reopenStop } = useBca()
  const drafts = useScuHereDrafts(state)
  const { notice, dismiss, track } = useRecalcNotice(plan)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // the START row's picker: the row's own CHANGE/SET and the NEXT STOP header's SET open it (Polish 3)
  const [startOpen, setStartOpen] = useState(false)
  // Polish 3: STOP DONE, a GAME LOG line and the map card's SCU HERE? open the STOP DONE panel here (never the Hold)
  const [stopDoneOpen, setStopDoneOpen] = useState<StopDoneOpen | null>(null)
  const locationById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])
  // past stops: the open done stop (its position in run.stops and its time), per device screen state, never sent or
  // persisted. The time keeps a shifted position (a contract removed) from naming another stop
  const [openDone, setOpenDone] = useState<PastStopRef | null>(null)
  const doneView = useMemo(() => livePastStopView(state, openDone), [state, openDone])
  const openIndex = doneView?.index ?? null
  /** the done stop at that position now, as a held identity; null when there is none */
  const refAt = (index: number): PastStopRef | null => {
    const at = state?.run?.stops[index]?.at
    return at === undefined ? null : { index, at }
  }
  // P7: an open stop that disappears (UNDO) or is replaced at its position closes, and its coming back does not
  // reopen it
  useEffect(() => {
    if (openDone !== null && doneView === null) setOpenDone(null)
  }, [openDone, doneView])
  const marks = useMemo(() => (state ? commodityCodes(state) : new Map<string, string>()), [state])
  // the 3D map and the stop list share the view and the selected stop
  // a lost WebGL context ends the 3D map for this screen: the 2D chart and the same list take over
  const [contextLost, setContextLost] = useState(false)
  const webgl = useMemo(hasWebGL, []) && !contextLost
  // P10: OPEN on a done stop's row on the map opens it in the list, which shows and scrolls to it
  // it is used once (DoneStops calls onRevealed): a later remount of the list never re-reveals over HIDE or re-scrolls
  const [doneReveal, setDoneReveal] = useState<{ index: number } | null>(null)
  const openDoneFromMap = (index: number): void => {
    const ref = refAt(index)
    if (ref === null) return
    setOpenDone(ref)
    setDoneReveal({ index })
  }
  const map = useRouteMap(plan, state, locations, bodies, webgl, { open: openIndex, onOpen: openDoneFromMap })
  // M2: once another stop is next (this one done elsewhere), its panel is gone for good: a later return there does
  // not reopen it unasked
  const nextAt = plan?.nextStop?.locationId ?? null
  useEffect(() => setStopDoneOpen((open) => (open && open.index === undefined && open.at !== nextAt ? null : open)), [nextAt])
  // a reorder waiting on the FINISH check is dropped once the route changes some other way (another reorder, another
  // device): SKIP then never applies a stale order over it (SA-R26)
  const routeKey = plan?.stops.map((s) => s.locationId).join('|') ?? ''
  useEffect(() => setStopDoneOpen((open) => (open?.pendingOrder ? { ...open, pendingOrder: undefined } : open)), [routeKey])
  // UNDO here as on the Manifest (spec §3.3): a refusal in the error banner, NOTHING TO UNDO as a passing notice
  const undoing = useUndo(undo, setError)
  // the state as the latest snapshot has it, read when an ack comes back (SA-R14)
  const latest = useRef(state)
  latest.current = state
  // NOT ROUTED: DISMISS hides it on this device until the objectives or their reasons change
  const unroutedNow = state && plan ? unroutedObjectives(plan, state) : []
  // NOT IN ROUTE: cargo that fits but the route leaves out (RRF-R6); DISMISS holds until it changes
  const leftOutNow = state && plan ? leftOutCargo(plan, state, locationById) : []
  const pending = useDismissed('route', {
    ...(unroutedNow.length > 0 && { unrouted: JSON.stringify(unroutedNow.map((u) => [u.objectiveId, u.reasons])) }),
    ...(leftOutNow.length > 0 && { leftOut: JSON.stringify(leftOutNow.map((l) => [l.text, l.reason])) })
  })

  if (!state || !plan) {
    return (
      <section className="panel placeholder" aria-label="ROUTE">
        <p className="label">WAITING FOR DATA…</p>
      </section>
    )
  }

  /** runs a user command, surfacing a rejection's text instead of swallowing it */
  const run = async (action: () => Promise<{ ok: boolean; error?: string }>, fallback: string): Promise<void> => {
    setError(null)
    setBusy(true)
    try {
      const r = await track(action)
      if (!r.ok) setError(r.error ?? fallback)
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  const setOrder = (order: string[] | null): Promise<void> =>
    run(() => send({ type: 'route.setManualOrder', origin: 'user', order }), 'The server rejected the order')

  /** the route's start point (AppState.currentLocation); resolves whether the server took it */
  const setStart = async (id: string): Promise<boolean> => {
    let taken = false
    await run(async () => {
      const r = await send({ type: 'location.setCurrent', origin: 'user', id })
      taken = r.ok
      return r
    }, 'The server rejected the start point')
    return taken
  }
  const startSet = state.currentLocationSet ?? null
  const startRow = (
    <StartRow
      current={state.currentLocation}
      locations={locations}
      onChange={setStart}
      set={startSet}
      open={startOpen}
      onOpenChange={setStartOpen}
      // UNDO beside SET / CHANGE (owner, 2026-12-08): the row shows in every state, the empty one too
      actions={<UndoButton onUndo={undoing.run} busy={undoing.busy} />}
    />
  )
  // Polish 4: the run's completed stops stay visible, above the START and the remaining stops
  const doneStops = (
    <DoneStops
      stops={state.run?.stops ?? []}
      locationById={locationById}
      openIndex={openIndex}
      onToggle={(i) => setOpenDone(openIndex === i ? null : refAt(i))}
      view={doneView}
      marks={marks}
      onShowInHold={onShowInHold}
      reveal={doneReveal}
      onRevealed={() => setDoneReveal(null)}
      reopenable={reopenable}
      onReopen={(id) => void run(() => reopenStop(id), 'The server could not reopen the stop')}
      busy={busy}
    />
  )
  const startName = state.currentLocation !== null ? (locationById.get(state.currentLocation)?.name ?? state.currentLocation) : null

  // Polish 3: each leg's quantum travel time and the remaining route's, for the selected ship (once the PC sent them)
  const qtView = status?.qt ?? null
  const qt = qtView ? routeQt(plan.stops, state.currentLocation, locations, qtFor(qtView, state.shipName)) : null

  const next = plan.nextStop
  // by place too: this plan is the snapshot's JSON, where nextStop is a copy of stops[0] (owner bug)
  const nextIndex = next ? Math.max(0, nextStopIndex(plan)) : -1
  const unrouted = pending.isDismissed('unrouted') ? [] : unroutedNow
  const leftOut = pending.isDismissed('leftOut') ? [] : leftOutNow
  // the stored order is what the plan follows only when the plan is manual: a stale one (RRF-R5) plans automatically
  const manual = plan.method === 'manual'
  const emptyText = activeContracts(state).length > 0 ? 'NO ROUTABLE STOPS' : 'NO ACTIVE CONTRACTS'
  // after the last stop the chart still shows where the ship is; with nothing to draw the zone says NO POSITION YET
  const current = state.currentLocation ? locationById.get(state.currentLocation) : undefined
  const showChart = plan.stops.length > 0 || (current?.pos != null && current.system !== null)

  // Polish 3: STOP DONE opens the panel. CONFIRM STOP records the stop as planned, an estimated pickup at its planned
  // (or typed) amount — the owner accepts it by confirming, overriding MP-R27 here; ADJUST SCU records the owner's
  // amounts. A GAME LOG line opens the same panel for its part. One batch each: UNDO reverts it in one step.
  const hints = logHints(state, plan)
  // the game log's completions that belong to no stop: muted notes in the message stack, nothing to tap (Polish 2 §1)
  const notes = logNotes(state)
  const ctx = { state, plan, ships }
  // the panel needs no hold plan: without one DONE AS PLANNED records the cargo lines by amount. It is the next stop's,
  // or a departure card's stop (PARTIAL), which need not be next (spec §4)
  const panelIndex =
    stopDoneOpen === null
      ? -1
      : stopDoneOpen.index !== undefined
        ? plan.stops[stopDoneOpen.index]?.locationId === stopDoneOpen.at
          ? stopDoneOpen.index
          : -1
        : next !== null && stopDoneOpen.at === next.locationId
          ? nextIndex
          : -1
  const panelStop = plan.stops[panelIndex] ?? null
  const panelOpen = stopDoneOpen !== null && panelStop !== null
  const panelOptions = { scope: stopDoneOpen?.scope ?? null, typed: drafts.typed, index: panelIndex, ...(stopDoneOpen?.only && { only: stopDoneOpen.only }) }
  const panelRows = panelOpen ? stopDoneRows(ctx, panelOptions) : []
  /** sends a stop batch; STOP ALREADY DONE (another device, a double tap) and ALREADY CONFIRMED are nothing wrong */
  const sendStop = (batch: ReturnType<typeof stopDoneCommands>, legs: string[], fallback: string, done: () => void): void => {
    // never an empty batch: it would ack ok and change nothing
    if (batch.length === 0) {
      setError(NOTHING_TO_RECORD_HERE)
      return
    }
    void run(async () => {
      const r = await sendBatch(batch)
      if (r.ok) {
        drafts.forget(legs)
        done()
        return r
      }
      if (r.error?.endsWith(ALREADY_CONFIRMED) || (r.error?.endsWith(STOP_ALREADY_DONE) && finishedAlready(batch, latest.current))) {
        done()
        return { ok: true }
      }
      return r
    }, fallback)
  }
  const confirmStopDone = (values: Record<string, number> | null): void => {
    if (!panelOpen || !stopDoneOpen) return
    const batch = stopDoneCommands(ctx, { ...panelOptions, values: values ?? undefined })
    const legs = panelRows.flatMap((r) => (r.legId !== null ? [r.legId] : []))
    // a reorder that opened the check: once the stop is done, the rest of the order as asked, without that visit (SA-R26)
    const order = stopDoneOpen.pendingOrder
    const place = panelStop?.locationId
    const rest = order && place !== undefined ? order.filter((id, i) => id !== place || order.indexOf(place) !== i) : null
    sendStop(batch, legs, stopDoneOpen.scope ? 'The server rejected the confirmation' : 'The server rejected the stop', () => {
      setStopDoneOpen(null)
      if (rest && rest.length > 0) void setOrder(rest)
    })
  }
  // what DONE AS PLANNED would send: nothing at all is said in the panel, never sent
  const nothingToRecord = panelOpen && stopDoneCommands(ctx, panelOptions).length === 0
  const openStopDone = (scope: LogHint | null, adjust = false): void => {
    if (!next) return
    setError(null)
    setStopDoneOpen({ scope, adjust, at: next.locationId })
  }
  // SKIP: nothing recorded; the view moves on to the stop after it (the map and the list select it), or the reorder that
  // opened the check is applied as it was asked (SA-R19)
  const skipStop = (): void => {
    const following = panelIndex + 1
    const order = stopDoneOpen?.pendingOrder
    setStopDoneOpen(null)
    if (order) return void setOrder(order)
    if (webgl && plan.stops[following]) map.selectFromList(following + 1)
  }
  // the YOU LEFT cards (spec §4): DONE records that stop as planned (by amount off the next stop), START untouched
  const departures = openDepartures(state, plan)
  const departureDone = (d: OpenDeparture): void =>
    sendStop(stopDoneCommands(ctx, { typed: drafts.typed, index: d.index, ...(d.parts && { only: d.parts }) }), [], 'The server rejected the stop', () => {})
  const departurePartial = (d: OpenDeparture): void => {
    setError(null)
    setStopDoneOpen({ scope: null, adjust: true, at: d.place, index: d.index, ...(d.parts && { only: d.parts }) })
  }
  const departureNotDone = (d: OpenDeparture): void =>
    void run(() => send({ type: 'departure.dismiss', origin: 'user', place: d.place }), 'The server rejected the answer')
  const nameOf = (id: string): string => locationById.get(id)?.name ?? id
  /**
   * Reordering on Route (drag, ▲ ▼): moving the next stop away from the head of the route is advancing past it, so it asks
   * FINISH <STOP>? first (owner, 2026-12-08; SA-R19); SKIP moves it as asked, without recording. Any other reorder applies.
   */
  const reorderStops = (from: number, to: number): void => {
    const order = reorderedLocationIds(plan, from, to)
    if (next !== null && order[0] !== next.locationId) {
      setError(null)
      setStopDoneOpen({ scope: null, adjust: false, at: next.locationId, pendingOrder: order })
      return
    }
    void setOrder(order)
  }
  const scopeText = (hint: LogHint): string => `GAME LOG: ${hint.side === 'pickup' ? 'PICKUP' : 'DROP-OFF'} · ${hint.title}`
  const panelKey = stopDoneOpen && panelStop ? `${panelStop.locationId}|${panelIndex}|${stopDoneOpen.scope?.keys.join(',') ?? ''}|${stopDoneOpen.adjust}` : ''
  // the panel shows: the whole stop always has its summary; a GAME LOG part needs a row of its own
  const panelShown = panelOpen && stopDoneOpen !== null && panelRows.length + (stopDoneOpen.scope ? 0 : 1) > 0

  return (
    <div className="route-screen route-fixed">
      <RouteHeader
        plan={plan}
        locationById={locationById}
        manual={manual}
        busy={busy}
        emptyText={emptyText}
        onStopDone={() => openStopDone(null)}
        onAuto={() => void setOrder(null)}
        onManual={() => void setOrder(plan.stops.map((s) => s.locationId))}
        start={{ name: startName, set: startSet }}
        qtTotal={qt?.total ?? null}
        qtPartial={qt?.partial ?? false}
        onSetStart={() => setStartOpen(true)}
      />
      <div className="route-body">
        <div className="route-map-zone route-chart panel">
          {/* below 900 px STOP DONE is a sheet over the body: this dims it, swallows taps and makes the rest inert */}
          {panelShown && <SheetBackdrop />}
          <RouteMessages>
            {panelShown && stopDoneOpen && panelStop && (
              <StopDonePanel
                key={panelKey}
                place={nameOf(panelStop.locationId)}
                scopeText={stopDoneOpen.scope ? scopeText(stopDoneOpen.scope) : stopDoneOpen.pendingOrder ? REORDER_SCOPE : null}
                rows={panelRows}
                startAdjusting={stopDoneOpen.adjust}
                busy={busy}
                nothingToRecord={nothingToRecord}
                onConfirm={confirmStopDone}
                onCancel={() => setStopDoneOpen(null)}
                onSkip={skipStop}
              />
            )}
            <DepartureCards departures={departures} nameOf={nameOf} busy={busy} onDone={departureDone} onPartial={departurePartial} onNotDone={departureNotDone} />
            <ErrorBanner text={error} onDismiss={() => setError(null)} />
            <UndoNotice text={undoing.info} onDismiss={undoing.clearInfo} />
            <LeftAtLines lines={leftAtLines(state, plan)} nameOf={nameOf} />
            <RouteWarnings plan={plan} manual={manual} />
            {leftOut.length > 0 && (
              <div className="banner red" role="alert" aria-label="Cargo not in route">
                <ul>
                  {leftOut.map((l) => (
                    <li key={`${l.objectiveId}|${l.legId ?? ''}`}>
                      <strong>{l.text}</strong> <span className="banner-note">{l.reason}</span>
                    </li>
                  ))}
                </ul>
                {leftOut.some((l) => l.autoOrder) && (
                  <button type="button" className="touch-target primary" disabled={busy} onClick={() => void setOrder(null)}>
                    AUTO-ORDER
                  </button>
                )}
                <button type="button" className="touch-target" onClick={() => pending.dismiss('leftOut')}>
                  DISMISS
                </button>
              </div>
            )}
            {unrouted.length > 0 && (
              <div className="banner amber" role="alert">
                <span>
                  {unrouted.length} {unrouted.length === 1 ? 'OBJECTIVE' : 'OBJECTIVES'} NOT ROUTED · FIX IN MANIFEST
                </span>
                <ul>
                  {unrouted.map((u) => (
                    <li key={u.objectiveId} className="mono">
                      {u.commodity} · {u.reasons.join(' · ')}
                    </li>
                  ))}
                </ul>
                <button type="button" className="touch-target" onClick={onOpenManifest}>
                  OPEN MANIFEST
                </button>
                <button type="button" className="touch-target" onClick={() => pending.dismiss('unrouted')}>
                  DISMISS
                </button>
              </div>
            )}
            {notes.length > 0 && (
              <div className="log-notes">
                {notes.map((note) => (
                  <p key={note.keys.join(' ')} className="log-note" title={note.commodities.join(' · ')}>
                    {logNoteText(note)}
                  </p>
                ))}
              </div>
            )}
            {notice && (
              <div className="banner notice" role="status">
                <span>
                  <NoticeText text={notice} />
                </span>
                <button type="button" className="touch-target" aria-label="Dismiss notice" onClick={dismiss}>
                  ✕
                </button>
              </div>
            )}
          </RouteMessages>
          {!showChart ? (
            <p className="label map-empty">NO POSITION YET</p>
          ) : webgl ? (
            <RouteMap
              sync={map}
              plan={plan}
              state={state}
              locations={locations}
              bodies={bodies}
              onOpenContract={openContractDetail}
              scuHereStop={next ? nextIndex + 1 : null}
              onScuHere={() => openStopDone(null, true)}
              onContextLost={() => setContextLost(true)}
              qt={qt?.legs}
            />
          ) : (
            <SystemChart plan={plan} locations={locations} currentLocation={state.currentLocation} />
          )}
        </div>
        <div className="route-side">
          <div className="stop-scroll">
            {doneStops}
            {startRow}
            {plan.stops.length === 0 ? (
              <section className="route-empty" aria-label={emptyText}>
                <p className="label">{emptyText}</p>
                {/* the line leads to + CONTRACT: without the button it would end on a dangling OR */}
                {onAddContract && (
                  <>
                    <p className="label">ACCEPT A CONTRACT IN GAME, OR</p>
                    <button type="button" className="primary touch-target" onClick={onAddContract}>
                      + CONTRACT
                    </button>
                  </>
                )}
              </section>
            ) : (
              <StopList
                stops={plan.stops}
                locationById={locationById}
                nextIndex={nextIndex}
                contractTitle={(id) => state.contracts[id]?.title ?? id}
                onOpenContract={openContractDetail}
                selectedIndex={webgl && map.selectedStop !== null ? map.selectedStop - 1 : null}
                unplaced={webgl ? map.model.unplaced : undefined}
                onSelect={webgl ? (i) => map.selectFromList(i + 1) : undefined}
                onReorder={reorderStops}
                logHints={hints}
                onConfirmHint={(hint) => openStopDone(hint)}
                busy={busy}
                qt={qt?.legs}
                needsMaxBox={(id) => needsMaxBoxAtPickup(state, id)}
                onToggleElevator={(id, has) =>
                  void run(() => send({ type: 'location.setElevatorOverride', origin: 'user', id, value: !has }), 'The server rejected the override')
                }
              />
            )}
          </div>
          <HoldTimeline stops={plan.stops} capacity={plan.capacity} />
        </div>
      </div>
    </div>
  )
}
