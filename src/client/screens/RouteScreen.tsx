import { useMemo, useState } from 'react'
import { logConfirmCommands, logHints, logNotes, type LogHint } from '@core/log/stopConfirm'
import { ALREADY_CONFIRMED } from '@core/model/commands'
import { qtFor, routeQt } from '@core/plan/qt'
import { useBca } from '../BcaProvider'
import { ENTER_SCU_HERE, legsAwaitingScu, scuHereLegs, typedFor, typedInvalid } from '../components/hold/holdModel'
import { useScuHereDrafts } from '../components/hold/scuHereDrafts'
import { RouteMap, useRouteMap } from '../components/map/RouteMap'
import { hasWebGL } from '../components/map/webgl'
import { activeContracts, messageOf } from '../components/manifest/manifestModel'
import { NoticeText } from '../components/manifest/NoticeText'
import { useRecalcNotice } from '../components/manifest/useRecalcNotice'
import { HoldTimeline } from '../components/route/HoldTimeline'
import { RouteHeader } from '../components/route/RouteHeader'
import { reorderedLocationIds, stopDoneCommands, unroutedObjectives } from '../components/route/routeModel'
import { StartRow } from '../components/route/StartRow'
import { StopList } from '../components/route/StopList'
import { SystemChart } from '../components/route/SystemChart'

export interface RouteScreenProps {
  /** opens the MANIFEST screen (used by the NOT ROUTED banner) */
  onOpenManifest: () => void
  /**
   * STOP DONE needs SCU HERE? first (a pickup the stop loads has only an estimate): opens the Hold
   * screen at that stop with the card focused (MP-R27)
   */
  onEnterScuHere?: () => void
}

export function RouteScreen({ onOpenManifest, onEnterScuHere }: RouteScreenProps): React.JSX.Element {
  const { state, plan, locations, bodies, ships, send, sendBatch, openContractDetail, status } = useBca()
  const drafts = useScuHereDrafts(state)
  const { notice, dismiss, track } = useRecalcNotice(plan)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // the START row's picker: the row's own CHANGE/SET and the NEXT STOP header's SET open it (Polish 3)
  const [startOpen, setStartOpen] = useState(false)
  const locationById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])
  // the 3D map and the stop list share the view and the selected stop
  // a lost WebGL context ends the 3D map for this screen: the 2D chart and the same list take over
  const [contextLost, setContextLost] = useState(false)
  const webgl = useMemo(hasWebGL, []) && !contextLost
  const map = useRouteMap(plan, state, locations, bodies, webgl)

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
    <StartRow current={state.currentLocation} locations={locations} onChange={setStart} set={startSet} open={startOpen} onOpenChange={setStartOpen} />
  )
  const startName = state.currentLocation !== null ? (locationById.get(state.currentLocation)?.name ?? state.currentLocation) : null

  // Polish 3: each leg's quantum travel time and the remaining route's, for the selected ship (once the PC sent them)
  const qtView = status?.qt ?? null
  const qt = qtView ? routeQt(plan.stops, state.currentLocation, locations, qtFor(qtView, state.shipName)) : null

  const next = plan.nextStop
  const nextIndex = next ? Math.max(0, plan.stops.indexOf(next)) : -1
  const step = plan.hold.steps[nextIndex]
  const unrouted = unroutedObjectives(plan, state)
  const emptyText = activeContracts(state).length > 0 ? 'NO ROUTABLE STOPS' : 'NO ACTIVE CONTRACTS'
  // after the last stop the chart still shows where the ship is
  const current = state.currentLocation ? locationById.get(state.currentLocation) : undefined
  const showChart = plan.stops.length > 0 || (current?.pos != null && current.system !== null)

  // STOP DONE never records an estimate as a leg's amount (MP-R27): the owner's typed amounts are
  // recorded as CONFIRM would; a loaded leg with only an estimate (or a refused typed amount) sends the
  // owner to SCU HERE? first
  /** to the Hold screen's SCU HERE? card of the next stop (MP-R27) */
  const enterScuHere = (): void => {
    if (onEnterScuHere) onEnterScuHere()
    else setError(ENTER_SCU_HERE)
  }
  const stopDone = (): void => {
    if (!next || !step) return
    const asks = scuHereLegs(state, next, ships)
    if (legsAwaitingScu(asks, next, drafts.typed).length > 0 || asks.some((l) => typedInvalid(l, drafts.typed[l.legId]))) {
      enterScuHere()
      return
    }
    void run(async () => {
      const r = await sendBatch(stopDoneCommands(step, next, { state, hold: plan.hold, entered: typedFor(asks, drafts.typed) }))
      if (r.ok) drafts.forget(asks.map((l) => l.legId))
      return r
    }, 'The server rejected the stop')
  }

  // the next stop's GAME LOG lines (Polish 2 §1): one tap is STOP DONE for the part the log covered
  const hints = logHints(state, plan)
  const confirmHint = (hint: LogHint): void => {
    if (!next) return
    const legs = new Set(hint.parts.flatMap((p) => (p.legId !== null ? [p.legId] : [])))
    const asks = scuHereLegs(state, next, ships).filter((l) => legs.has(l.legId))
    // an estimate is never recorded as known (MP-R27): SCU HERE? first, as for STOP DONE
    if (legsAwaitingScu(asks, next, drafts.typed).length > 0 || asks.some((l) => typedInvalid(l, drafts.typed[l.legId]))) {
      enterScuHere()
      return
    }
    void run(async () => {
      const r = await sendBatch(logConfirmCommands(hint, { state, plan, entered: typedFor(asks, drafts.typed) }))
      if (r.ok) drafts.forget(asks.map((l) => l.legId))
      // another device confirmed this line first: nothing is wrong, and the line leaves with the next snapshot
      if (!r.ok && r.error?.endsWith(ALREADY_CONFIRMED)) return { ok: true }
      return r
    }, 'The server rejected the confirmation')
  }

  return (
    <div className="route-screen route-fixed">
      <RouteHeader
        plan={plan}
        locationById={locationById}
        manual={state.manualOrder !== null}
        busy={busy}
        emptyText={emptyText}
        onStopDone={stopDone}
        onAuto={() => void setOrder(null)}
        onManual={() => void setOrder(plan.stops.map((s) => s.locationId))}
        logHints={hints}
        onConfirmHint={confirmHint}
        logNotes={logNotes(state)}
        start={{ name: startName, set: startSet }}
        qtTotal={qt?.total ?? null}
        onSetStart={() => setStartOpen(true)}
      />
      {error && (
        <div className="banner red" role="alert">
          <span>{error}</span>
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
      {plan.stops.length === 0 && (
        <section className="panel placeholder" aria-label={emptyText}>
          <p className="label">{emptyText}</p>
          {startRow}
        </section>
      )}
      {showChart && (
        <div className="route-body">
          <div className="route-chart panel">
            {webgl ? (
              <RouteMap
                sync={map}
                plan={plan}
                state={state}
                locations={locations}
                bodies={bodies}
                onOpenContract={openContractDetail}
                scuHereStop={next ? nextIndex + 1 : null}
                onScuHere={enterScuHere}
                onContextLost={() => setContextLost(true)}
                qt={qt?.legs}
              />
            ) : (
              <SystemChart plan={plan} locations={locations} currentLocation={state.currentLocation} />
            )}
          </div>
          {plan.stops.length > 0 && (
            <div className="route-side">
              <div className="stop-scroll">
                {startRow}
                <StopList
                  stops={plan.stops}
                  locationById={locationById}
                  nextIndex={nextIndex}
                  contractTitle={(id) => state.contracts[id]?.title ?? id}
                  onOpenContract={openContractDetail}
                  selectedIndex={webgl && map.selectedStop !== null ? map.selectedStop - 1 : null}
                  unplaced={webgl ? map.model.unplaced : undefined}
                  onSelect={webgl ? (i) => map.selectFromList(i + 1) : undefined}
                  onReorder={(from, to) => void setOrder(reorderedLocationIds(plan, from, to))}
                  logHints={hints}
                  onConfirmHint={confirmHint}
                  busy={busy}
                  qt={qt?.legs}
                  onToggleElevator={(id, has) =>
                    void run(() => send({ type: 'location.setElevatorOverride', origin: 'user', id, value: !has }), 'The server rejected the override')
                  }
                />
              </div>
              <HoldTimeline stops={plan.stops} capacity={plan.capacity} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
