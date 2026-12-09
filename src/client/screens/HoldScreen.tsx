import { useEffect, useMemo, useRef, useState } from 'react'
import { FLEETYARDS_BOW_CONFLICT, FLEETYARDS_NOT_USED, HOLO_SOURCE_FLEETYARDS, type FleetyardsGridsView } from '@core/hold/fleetyardsGrids'
import { HOLO_SOURCE_ESTIMATE, type HoloEntry } from '@core/hold/holoCalibration'
import type { BoxPlacement, ShipHold } from '@core/hold/types'
import { commodityCodes, commodityKey } from '@core/model/commodityCodes'
import { commodityColors } from '@core/model/commodityColors'
import { livePastStopView, type PastStopRef } from '@core/model/pastStops'
import type { PlanStop } from '@core/plan/buildPlan'
import { normalizeDirection, sameDirection, type CameraDirection } from '@shared/camera'
import type { AckResult } from '../connection'
import { useBca } from '../BcaProvider'
import { ErrorBanner, useDismissed } from '../components/banners'
import { AdjustAboard } from '../components/hold/AdjustAboard'
import { CargoChips } from '../components/hold/CargoChips'
import { ColorBySwitch } from '../components/hold/ColorBySwitch'
import { useColorBy, type ColorBy } from '../components/hold/colorBy'
import { DestinationChips } from '../components/hold/DestinationChips'
import { HeldStopView } from '../components/hold/HeldStopView'
import { groupByContract, groupByDestination, holdLetters, toggleGroup, type CheckGroup } from '../components/hold/dropGroups'
import { VIEW_DIR, type HoldCameraView } from '../components/hold/holdGeometry'
import { useHologramToggle, useShipHologram } from '../components/hold/holoClient'
import { HoldIssues } from '../components/hold/HoldIssues'
import { HoldLegend } from '../components/hold/HoldLegend'
import { HoldSideTools } from '../components/hold/HoldSideTools'
import { useBandHeight } from '../components/hold/bandHeight'
import {
  allChecked,
  confirmLegCommands,
  legsAwaitingScu,
  scuHereLegs,
  typedFor,
  typedInvalid,
  type ScuHereLeg,
  type StopChecks
} from '../components/hold/holdModel'
import { sameFocus, useHoldFocus, type Focus } from '../components/hold/holdFocus'
import { LazyHoldCanvas } from '../components/hold/LazyHoldCanvas'
import { PartialTurnIn } from '../components/hold/PartialTurnIn'
import { Tip } from '../help/Tip'
import { ScuHereCard } from '../components/hold/ScuHereCard'
import { useScuHereDrafts } from '../components/hold/scuHereDrafts'
import { PastStopPanel } from '../components/hold/PastStopPanel'
import { loadedAtText } from '../components/route/pastStopText'
import { OffGridList, StopChecklist, type ChecklistRow, type OffGridToggles, type RowTarget } from '../components/hold/StopChecklist'
import { StopHeader } from '../components/hold/StopHeader'
import { arrivalOf, blockedStops, boxInfo, holdCargo, holdLegend, nextDrop, unplacedOf, type BoxInfo } from '../components/hold/stopView'
import { activeContracts, messageOf } from '../components/manifest/manifestModel'
import { DepartureCards, LeftAtLines, UndoNotice, useUndo } from '../components/route/StopAdvance'
import { finishedAlready, leftAtLines, openDepartures, type OpenDeparture } from '../components/route/stopAdvanceModel'
import { NOTHING_TO_RECORD_HERE, StopDonePanel } from '../components/route/StopDonePanel'
import { overlayScene, overlaySteps } from '../overlay/overlayModel'
import { STOP_ALREADY_DONE, type Command } from '@core/model/commands'
import { stopDoneCommands, stopDoneRows, valuesFromChecks } from '@core/plan/stopDone'
import { stopVisit, visitKey } from '@core/plan/stopVisit'

const VIEWS: { id: HoldCameraView; label: string; direction: CameraDirection }[] = (
  [
    { id: 'iso', label: 'ISO' },
    { id: 'top', label: 'TOP' },
    { id: 'side', label: 'SIDE' }
  ] as const
).map((v) => ({ ...v, direction: normalizeDirection(VIEW_DIR[v.id])! }))

/** the preset the shared camera looks from (within 1°): ISO before any is shared, none for a free angle */
const presetOf = (camera: CameraDirection | null): HoldCameraView | null =>
  camera ? (VIEWS.find((v) => sameDirection(v.direction, camera))?.id ?? null) : 'iso'

/** shown when the server refuses a camera direction without saying why */
export const CAMERA_NOT_SHARED = 'CAMERA ANGLE NOT SHARED'
/** shown when the server refuses NEXT STOP on a held stop without saying why */
export const HELD_NOT_RELEASED = 'HELD STOP NOT RELEASED'

/** ▶ during the wait after a confirm: ignored, never a preview of the next stop (SA-R9) */
const ignoreFinish = (): void => {}
/** how long STOP COMPLETE and ▶ wait after a confirm (SA-R9) */
export const DISARM_MS = 1500
/** how long after the FINISH check opens on the Hold its actions answer (SA-R9) */
export const FINISH_ARM_MS = 400

/** the hold on arrival (this stop's unloads) or after it (this stop's loads in their planned spots) */
type Phase = 'before' | 'after'

/** beside HOLOGRAM · ON while the hologram is an estimate from the model's bounds */
export const HOLO_ESTIMATED = 'ESTIMATED · CALIBRATE IN SETTINGS'
/** where the toggle would be, for a ship with no FleetYards model */
export const NO_HOLOGRAM = 'NO HOLOGRAM FOR THIS SHIP'

/**
 * Beside HOLOGRAM · ON while FleetYards' grids place the hologram (muted): `GRIDS: FLEETYARDS`, how many of the main
 * grids they place when not all (the others are estimated), and FleetYards' game data version.
 */
export function fleetyardsTag(entry: HoloEntry, hold: ShipHold | null | undefined): string {
  const main = (hold?.bays ?? []).filter((b) => b.autoLoad)
  const placed = main.filter((b) => entry.grids[b.id]).length
  const share = placed < main.length ? ` (${placed} OF ${main.length})` : ''
  return `GRIDS: FLEETYARDS${share}${entry.gameVersion ? ` · ${entry.gameVersion}` : ''}`
}

/**
 * Why FleetYards' grids are not placing the hologram (muted), when they would have: the entry drawn is the estimate or
 * an unverified hand calibration, and FleetYards' grids could not be had or used. Null otherwise.
 */
export function fleetyardsNote(entry: HoloEntry | null, view: FleetyardsGridsView | null, overridden: boolean): string | null {
  if (!entry || !view || view.status === 'ok' || !view.reason || overridden) return null
  if (entry.source === 'user' || entry.source === HOLO_SOURCE_FLEETYARDS || (entry.verified && !entry.seed)) return null
  return FLEETYARDS_NOT_USED[view.reason]
}

const NO_CHECKS: StopChecks = { unload: [], load: [] }
const toggled = (ids: string[], id: string): string[] => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id])
const without = (ids: string[], drop: string[]): string[] => ids.filter((id) => !drop.includes(id))
const kept = (ids: string[], listed: string[]): string[] => ids.filter((id) => listed.includes(id))

export interface HoldScreenProps {
  /** opened by another screen's STOP button that needs SCU HERE? first: shown, and the card focused */
  notice?: string | null
  /**
   * SHOW IN HOLD on a done stop (past stops §5.3, P9): the next stop BEFORE LOADING, the boxes it loaded lit, a bar and
   * a side panel; per device, never sent. Held by identity and read live from the state: once that stop is gone (UNDO,
   * a contract removed, an archive) the highlight ends (P7)
   */
  pastStop?: PastStopRef | null
  /** the stop highlight ended (CLEAR, or another focus choice) */
  onClearPastStop?: () => void
}

/**
 * The stop view kept open while unloading: the selected stop's hold in 3D, what to pull and load
 * there, and STOP COMPLETE, which sends what was ticked as one batch.
 */
export function HoldScreen({ notice = null, pastStop = null, onClearPastStop }: HoldScreenProps = {}): React.JSX.Element {
  const { state, plan, locations, ships, send, sendBatch, openContractDetail, view: shared, setCamera, releaseHeld, undo } = useBca()
  const locationById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])
  // stops after the next one; > 0 is a read-only preview
  const [offset, setOffset] = useState(0)
  // a preview follows the next stop: once it changes (finished here or anywhere) the view is back on it (spec §2.6)
  const nextVisit = state && plan ? visitKey(state, plan, 0) : null
  useEffect(() => setOffset(0), [nextVisit])
  // the FINISH check (spec §3.1): its plan stop and whether it opened on ADJUST
  const [finish, setFinish] = useState<{ index: number; adjust: boolean; only?: string[] } | null>(null)
  useEffect(() => setFinish(null), [nextVisit])
  // SA-R9: after a confirm STOP COMPLETE and ▶ wait a moment, so a double tap never reaches the next stop
  const [disarmed, setDisarmed] = useState(false)
  const disarmTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const disarm = (): void => {
    setDisarmed(true)
    if (disarmTimer.current) clearTimeout(disarmTimer.current)
    disarmTimer.current = setTimeout(() => setDisarmed(false), DISARM_MS)
  }
  useEffect(() => () => void (disarmTimer.current && clearTimeout(disarmTimer.current)), [])
  // the camera is shared by every client: a preset is marked while the shared direction is its own
  const camera = shared?.camera ?? null
  const preset = presetOf(camera)
  const [phase, setPhase] = useState<Phase>('before')
  // the row or chip hovered and the one pinned (a box row pinned is the selected box), shared by lists and legend
  const focus = useHoldFocus()
  // SHOW IN HOLD (P9): a done stop given opens the hold as it is now (the next stop, BEFORE LOADING) with its boxes pinned
  const pastStopView = useMemo(() => livePastStopView(state, pastStop), [state, pastStop])
  const pastStopKey = pastStopView ? `${pastStopView.index}|${pastStopView.at}` : ''
  // the done stop whose highlight ended (CLEAR or another focus choice): it stays given until the opener lets it go
  const [endedKey, setEndedKey] = useState<string | null>(null)
  useEffect(() => {
    if (!pastStopView) return
    setEndedKey(null)
    setOffset(0)
    setPhase('before')
    focus.setPin({ kind: 'stop', objectiveIds: pastStopView.objectiveIds })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pastStopKey stands for the done stop given
  }, [pastStopKey])
  // a snapshot that changes which objectives the stop loaded (a contract removed) keeps the pin on what is true now
  const pinnedIds = pastStopView?.objectiveIds.join(',') ?? ''
  useEffect(() => {
    if (pastStopView && focus.pin?.kind === 'stop' && focus.pin.objectiveIds.join(',') !== pinnedIds) {
      focus.setPin({ kind: 'stop', objectiveIds: pastStopView.objectiveIds })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pinnedIds stands for the live view's objectives
  }, [pinnedIds])
  // the stop pin ends with CLEAR or any other focus choice (a row, a chip, a box, Esc): the opener is told once
  const stopPinned = useRef(false)
  const clearPastStop = useRef(onClearPastStop)
  clearPastStop.current = onClearPastStop
  const currentKey = useRef(pastStopKey)
  currentKey.current = pastStopKey
  useEffect(() => {
    if (focus.pin?.kind === 'stop') stopPinned.current = true
    else if (stopPinned.current) {
      stopPinned.current = false
      setEndedKey(currentKey.current)
      clearPastStop.current?.()
    }
  }, [focus.pin])
  // P7: the stop given is gone (UNDO, a contract removed, an archive): its pin, bar and panel end, and the opener is told
  const pastStopGone = pastStop !== null && pastStopView === null
  useEffect(() => {
    if (!pastStopGone) return
    // a stop pin's end tells the opener (above); otherwise it is told here
    if (focus.pin?.kind === 'stop') focus.setPin(null)
    else clearPastStop.current?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the stop going matters
  }, [pastStopGone])
  // while it lasts, the normal next-stop view stands in for a held stop: the held view has no stop pin nor panel
  const pastStopActive = pastStopView !== null && endedKey !== pastStopKey
  // what a box's colour means on this device: its destination or its cargo
  const [colorBy, setColorBy] = useColorBy()
  // rows the owner unticked, by box id: a plan change (a contract accepted mid-stop) keeps them while
  // their boxes are still listed, and new rows start ticked
  const [unticked, setUnticked] = useState<StopChecks>(NO_CHECKS)
  const [drawer, setDrawer] = useState<'partial' | 'aboard' | null>(null)
  const [error, setError] = useState<string | null>(null)
  // UNDO here as on the Manifest (spec §3.3)
  const undoing = useUndo(undo, setError)
  // the state as the latest snapshot has it, read when an ack comes back (SA-R14)
  const latest = useRef(state)
  latest.current = state
  /** the last camera error put in the banner: a camera turn that goes through clears that one only */
  const cameraError = useRef<string | null>(null)
  const [busy, setBusy] = useState(false)
  // SCU HERE? amounts typed and not confirmed yet, by leg id, kept app-wide: STOP COMPLETE records them as
  // CONFIRM would (MP-R26, MP-R27)
  const drafts = useScuHereDrafts(state)
  const typed = drafts.typed
  // a STOP button needs an amount first: the notice shown and the card focused (MP-R27)
  // (it belongs to the stop it was given at)
  const [ask, setAsk] = useState<{ text: string; n: number; place: string | null } | null>(
    notice ? { text: notice, n: 1, place: plan?.stops[0]?.locationId ?? null } : null
  )
  // the ship hologram: the calibration the PC serves, FleetYards' grids, and this client's ON/OFF
  const [hologramOn, setHologramOn] = useHologramToggle()
  const shipHold = plan?.hold.hold ?? null
  const holoShip = shipHold?.ship ?? null
  const { calibration: holoCalibration, fleetyards, entry: holoEntry, drawn: holoDrawn, shownHold } = useShipHologram(shipHold, hologramOn)
  const holoNote = hologramOn ? fleetyardsNote(holoEntry, fleetyards, !!holoShip && !!holoCalibration?.overridden.includes(holoShip)) : null

  // unticks belong to the next stop: forget those whose box it no longer lists (ids are positional
  // and change once cargo moves, so a stale id could name another box)
  const next = plan?.hold.steps[0]
  const nextKey = next ? `${next.unload.map((u) => u.boxId).join(',')}|${next.load.join(',')}` : ''
  useEffect(() => {
    const listed = next ? allChecked(next) : NO_CHECKS
    setUnticked((u) => {
      const pruned = { unload: kept(u.unload, listed.unload), load: kept(u.load, listed.load) }
      return pruned.unload.length === u.unload.length && pruned.load.length === u.load.length ? u : pruned
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nextKey stands for the next stop's rows
  }, [nextKey])
  // the hold plan's warnings: DISMISS hides one on this device while it still says the same
  const pending = useDismissed('hold', Object.fromEntries((plan?.hold.warnings ?? []).map((w) => [w, w])))

  // the stops whose unload is really blocked, from the stop on view on (HWC-R1); a hook, so above the data guard (HWC-R6)
  const blocked = useMemo(
    () => (plan && plan.stops.length > 0 ? blockedStops(plan.hold.hold, plan.hold, Math.min(offset, plan.stops.length - 1)) : []),
    [plan, offset]
  )

  // the toolbar band floating over the 3D view's top: the camera frames the hold in the part below it
  const [bandHeight, bandRef] = useBandHeight()

  if (!state || !plan) {
    return (
      <section className="panel placeholder" aria-label="HOLD">
        <p className="label">WAITING FOR DATA…</p>
      </section>
    )
  }

  /**
   * turns the shared camera; a refusal or a lost connection shows in the error banner (the view stays where it was),
   * and a turn that goes through clears it again (an error the banner shows for something else stays)
   */
  const turnCamera = (direction: CameraDirection): void => {
    const shown = (text: string): void => {
      cameraError.current = text
      setError(text)
    }
    setCamera(direction).then(
      (r) => {
        if (!r.ok) return shown(r.error ?? CAMERA_NOT_SHARED)
        const last = cameraError.current
        cameraError.current = null
        if (last !== null) setError((e) => (e === last ? null : e))
      },
      (e: unknown) => shown(messageOf(e))
    )
  }

  /** NEXT STOP on a held stop: lets it go for every client; a refusal or a lost connection shows in the error banner */
  const release = (): void => {
    releaseHeld().then(
      (r) => setError(r.ok ? null : (r.error ?? HELD_NOT_RELEASED)),
      (e: unknown) => setError(messageOf(e))
    )
  }

  /** runs a user command, surfacing a rejection's text instead of swallowing it */
  const run = async (action: () => Promise<AckResult>, fallback: string): Promise<void> => {
    setError(null)
    setBusy(true)
    try {
      const r = await action()
      if (!r.ok) setError(r.error ?? fallback)
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  const stops = plan.stops
  // the plan lists only stops still ahead: the first one is the next stop
  const nextIndex = 0
  const index = Math.min(nextIndex + offset, stops.length - 1)
  const stop = stops[index]
  const step = plan.hold.steps[index]
  const preview = index !== nextIndex

  const listed = step ? allChecked(step) : NO_CHECKS
  const checks: StopChecks = { unload: without(listed.unload, unticked.unload), load: without(listed.load, unticked.load) }
  const setChecks = (next: StopChecks): void =>
    setUnticked({ unload: without(listed.unload, next.unload), load: without(listed.load, next.load) })

  const info = (id: string): BoxInfo => boxInfo(id, plan.hold, state, locationById)
  // the run's cargo marks: the same on the box tops, the CARGO chips and the lists
  const codes = commodityCodes(state)
  // a colour per commodity, in mark order: the boxes and the cargo chips in COLOR BY CARGO
  const cargoColors = commodityColors(codes)
  // a letter per drop-off, in the order the route drops there, the same on every stop of the route
  const nameOf = (id: string): string => locationById.get(id)?.name ?? id
  const letters = holdLetters(stops, plan.hold.boxes, nameOf)
  // a stop the game confirmed on its own stays in place of the next stop until released (§5.7); later stops preview
  const heldStop = offset === 0 && !pastStopActive ? (shared?.held ?? null) : null
  const heldScene = heldStop ? overlayScene(heldStop, plan) : null
  const badged = (groups: CheckGroup[], badge: (r: BoxInfo, i: number, g: CheckGroup) => string): CheckGroup<ChecklistRow>[] =>
    groups.map((g) => ({ ...g, rows: g.rows.map((r, i) => ({ ...r, badge: badge(r, i, g) })) }))
  // unloads by contract, each box with this stop's letter and its pull order (A1, A2…; its 3D badge is the number);
  // loads by drop-off, each box numbered in its group (A1, A2…)
  const pullOrder = new Map((step?.unload ?? []).map((u) => [u.boxId, u.order]))
  const unloadGroups = badged(groupByContract((step?.unload ?? []).map((u) => info(u.boxId)), letters), (r, _, g) => `${g.letter}${pullOrder.get(r.id)}`)
  const loadGroups = badged(groupByDestination((step?.load ?? []).map(info), letters), (_, i, g) => `${g.letter}${i + 1}`)
  const unloadRows: ChecklistRow[] = unloadGroups.flatMap((g) => g.rows)
  const loadRows: ChecklistRow[] = loadGroups.flatMap((g) => g.rows)

  // a box row: pins its box (selected, cyan in 3D) and shows the phase it is in; selecting it again unpins
  const selected = focus.pin?.kind === 'box' ? focus.pin.boxId : null
  const select = (boxId: string): void => {
    focus.togglePin({ kind: 'box', boxId })
    if (selected !== boxId) setPhase(step?.load.includes(boxId) ? 'after' : 'before')
  }
  const groupFocus = (side: 'unload' | 'load', target: RowTarget): Focus =>
    'box' in target ? { kind: 'box', boxId: target.box } : { kind: 'group', side, key: target.group }

  // 3D data mapping (routeHold): a box keeps one spot for its whole time aboard. BEFORE shows the
  // hold on arrival (hold.initial for the next stop, else the hold the previous stop leaves:
  // everything aboard on arrival, including the boxes delivered here) with this stop's unloads
  // highlighted; AFTER LOADING shows step.placements (what stays aboard plus this stop's loads at their
  // planned spots) with the loads highlighted. No box carries its group letter: its colour is its destination.
  const arrival = step ? arrivalOf(plan.hold, index) : null
  // one line per stop from this one on whose unload is really blocked (HWC-R1); the check runs above the data guard
  const blockedLines = blocked.map((b) => ({
    stopIndex: b.stopIndex,
    stop: stops[b.stopIndex] ? nameOf(stops[b.stopIndex]!.locationId) : '—',
    stuck: b.stuck.map(info),
    liftOut: b.liftOut.length
  }))
  const placements: BoxPlacement[] = step ? (phase === 'before' ? arrival!.placements : step.placements) : []
  // BEFORE: the unloads with their pull order (1, 2… as in the UNLOAD rows); AFTER LOADING: the loads, unnumbered
  const highlight: Record<string, string> = Object.fromEntries(
    phase === 'before' ? unloadRows.map((r) => [r.id, String(pullOrder.get(r.id) ?? '')]) : loadRows.map((r) => [r.id, ''])
  )

  // SCU HERE? for each pickup the next stop loads whose amount is not known yet
  const asks = stop && !preview ? scuHereLegs(state, stop, ships) : []
  const typedHere = typedFor(asks, typed)
  const awaiting = stop ? legsAwaitingScu(asks, stop, typed) : []
  const asking = ask !== null && awaiting.length > 0 && ask.place === (stops[0]?.locationId ?? null) ? ask : null

  /**
   * STOP COMPLETE and ▶ on the next stop open the FINISH check (spec §3.1): one STOP DONE rule with Route (SA-R5).
   * Without a hold step the stop is recorded by amount; an estimate is recorded only by the check's DONE AS PLANNED,
   * whose summary names it (EST).
   */
  const complete = (): void => {
    if (!stop || disarmed) return
    // a typed amount the reducer would refuse is fixed first, never replaced by the estimate
    if (asks.some((l) => typedInvalid(l, typedHere[l.legId]))) {
      setError('FIX SCU HERE FIRST')
      return
    }
    setError(null)
    setFinish({ index: nextIndex, adjust: false })
  }
  const ctx = { state, plan, ships }
  // the check's stop: the next one (its ticks apply), or a departure card's (PARTIAL)
  const finishStop = finish ? (stops[finish.index] ?? null) : null
  const finishTicks = finish && finish.index === nextIndex && step && index === nextIndex ? checks : undefined
  const finishRows = finishStop ? stopDoneRows(ctx, { typed, index: finish!.index, ...(finish!.only && { only: finish!.only }) }) : []
  const finishShown = finishTicks ? valuesFromChecks(finishRows, plan, finish!.index, finishTicks, typed) : {}
  /** sends a stop batch; STOP ALREADY DONE (another device, a double tap) is nothing wrong */
  const sendStop = (batch: Command[], legs: string[]): void => {
    if (batch.length === 0) {
      setError(NOTHING_TO_RECORD_HERE)
      return
    }
    focus.setPin(null)
    void run(async () => {
      const r = await sendBatch(batch)
      const done = r.ok || ((r.error?.endsWith(STOP_ALREADY_DONE) ?? false) && finishedAlready(batch, latest.current))
      if (done) {
        // the next stop starts with every row ticked and nothing typed; STOP COMPLETE and ▶ wait a moment (SA-R9)
        setFinish(null)
        setUnticked(NO_CHECKS)
        drafts.forget(legs)
        disarm()
      }
      return done ? { ok: true } : r
    }, 'The server rejected the stop')
  }
  const confirmFinish = (values: Record<string, number> | null): void => {
    if (!finish || !finishStop) return
    const batch = stopDoneCommands(ctx, { typed, index: finish.index, ...(finish.only && { only: finish.only }), ...(values ? { values } : finishTicks ? { checks: finishTicks } : {}) })
    sendStop(batch, finishRows.flatMap((r) => (r.legId !== null ? [r.legId] : [])))
  }
  // SKIP: nothing recorded; the view previews the stop after it
  const skipFinish = (): void => {
    const following = (finish?.index ?? nextIndex) + 1
    setFinish(null)
    if (stops[following]) setOffset(following - nextIndex)
  }
  // the YOU LEFT cards (spec §4), as on Route
  const departures = openDepartures(state, plan)
  // BEFORE: a box aboard is confirmed where the owner put it
  const moveBox = (placement: BoxPlacement): void => void run(() => send({ type: 'box.move', origin: 'user', placement }), 'The server rejected the move')
  // AFTER LOADING: a load still waits, so a move is a pin (the planner's target, kept for its whole stay). One
  // batch (one UNDO) pins every load of the stop: the moved box at its new spot, the others where they are shown,
  // so moving one box never reshuffles the rest
  const loadsHere = new Set(step?.load ?? [])
  const moveLoad = (placement: BoxPlacement): void => {
    const shown = (step?.placements ?? []).filter((p) => loadsHere.has(p.boxId) && p.boxId !== placement.boxId)
    void run(() => sendBatch([...shown, placement].map((p) => ({ type: 'box.move', origin: 'user', placement: p }))), 'The server rejected the move')
  }
  // AFTER LOADING: the stop each box leaves at, for the boxes the planner lets carry a pin (confirmed aboard, or
  // loaded here); a box rests only on carriers that stay at least as long
  const leavesAt = new Map(plan.hold.steps.flatMap((s, i) => s.unload.map((u) => [u.boxId, i] as const)))
  const confirmed = new Set(plan.hold.current.map((p) => p.boxId))
  const stays: Record<string, number> = Object.fromEntries(
    (step?.placements ?? []).filter((p) => confirmed.has(p.boxId) || loadsHere.has(p.boxId)).map((p) => [p.boxId, leavesAt.get(p.boxId) ?? Infinity])
  )
  // a touch-only screen (the tablet) moves by tap-tap, a mouse by dragging (as main.tsx tells them apart)
  const touchOnly = typeof matchMedia === 'function' && !matchMedia('(any-pointer: fine)').matches
  // the hint only while something can be moved: a box on a bay before the stop, a load placed after it
  const canMoveSome = phase === 'before' ? (arrival?.placements.length ?? 0) > 0 : (step?.placements ?? []).some((p) => loadsHere.has(p.boxId))
  const setAboard = (objectiveId: string, scu: number): void =>
    void run(() => send({ type: 'cargo.setAboard', origin: 'user', objectiveId, scu }), 'The server rejected the correction')

  const confirmLeg = (leg: ScuHereLeg, scu: number, at: PlanStop): void =>
    void run(async () => {
      // the next stop's visit: the pickup joins its record, and a CONFIRM that finishes the stop closes it (SA-R2)
      const visit = stopVisit(state, plan, nextIndex)
      const r = await sendBatch(confirmLegCommands(step, leg, scu, { state, hold: plan.hold, stop: at, ...(visit && { visit }) }))
      if (r.ok) drafts.forget([leg.legId])
      return r
    }, 'The server rejected the amount')
  // NONE HERE: nothing (more) here, i.e. what was collected there (MP-R10); on the stop's last work it
  // completes the stop like a finishing CONFIRM (MP-R21)
  const noneHere = (leg: ScuHereLeg, at: PlanStop): void => confirmLeg(leg, state.collected[leg.legId] ?? 0, at)

  // off the grid: the owner's toggles of boxes aboard now, and the boxes off it on arrival
  const now = plan.hold.initial
  const offOnArrival = arrival?.offGrid ?? []
  const keptOff = new Set(state.boxOffGrid)
  const toggles: OffGridToggles = {
    aboard: new Set([...now.placements.map((p) => p.boxId), ...now.offGrid.map((p) => p.boxId), ...now.unplaced]),
    toggled: keptOff,
    auto: new Set(offOnArrival.map((p) => p.boxId).filter((id) => !keptOff.has(id))),
    disabled: preview || busy,
    onToggle: (boxId, offGrid) =>
      void run(() => send({ type: 'box.setOffGrid', origin: 'user', boxIds: [boxId], offGrid }), 'The server rejected the change')
  }
  const offGridRows: ChecklistRow[] = offOnArrival.map((p) => ({ ...info(p.boxId), badge: String(p.x + 1) }))
  const moveBackRows: ChecklistRow[] = (step?.moveBack ?? []).map((id, i) => ({ ...info(id), badge: String(i + 1) }))
  const offGridShown = step ? (phase === 'before' ? offOnArrival : step.offGrid) : []

  // the boxes a hovered or pinned row or chip (destination or cargo) stands for: brightened in 3D (the rest faded while one is pinned)
  const shownBoxes = [...placements, ...offGridShown]
  const groupsOf = { unload: unloadGroups, load: loadGroups }
  const destOf = new Map(plan.hold.boxes.map((b) => [b.id, b.destId]))
  // a box the view does not list is unknown cargo (the empty key), as holdCargo counts it
  const cargoOf = new Map(plan.hold.boxes.map((b) => [b.id, commodityKey(b.commodity)]))
  // P2: a box aboard belongs to a done stop when its objective was picked up there
  const objectiveOf = new Map(plan.hold.boxes.map((b) => [b.id, b.objectiveId]))
  const boxesOf = (f: Focus | null): string[] => {
    if (!f) return []
    if (f.kind === 'box') return [f.boxId]
    if (f.kind === 'dest') return shownBoxes.filter((p) => (destOf.get(p.boxId) ?? null) === f.destId).map((p) => p.boxId)
    if (f.kind === 'cargo') return shownBoxes.filter((p) => (cargoOf.get(p.boxId) ?? '') === f.commodity).map((p) => p.boxId)
    // I2: only boxes aboard now: never one of the objective's boxes loaded at a later stop (AFTER LOADING, a preview)
    if (f.kind === 'stop') return shownBoxes.filter((p) => toggles.aboard.has(p.boxId) && f.objectiveIds.includes(objectiveOf.get(p.boxId) ?? '')).map((p) => p.boxId)
    return (groupsOf[f.side].find((g) => g.key === f.key)?.rows ?? []).map((r) => r.id)
  }
  const bright = [...new Set([...boxesOf(focus.pin), ...boxesOf(focus.hover)])]
  const shownIds = new Set(shownBoxes.map((p) => p.boxId))
  // a pin fades the rest only while one of its boxes is on view (a group pinned, then BEFORE / AFTER switched: none is)
  const fadeOthers = boxesOf(focus.pin).some((id) => shownIds.has(id))
  const listFocus = (side: 'unload' | 'load') => ({
    onGroupOpen: (key: string, open: boolean): void => {
      const f: Focus = { kind: 'group', side, key }
      if (open) focus.setPin(f)
      else if (sameFocus(focus.pin, f)) focus.setPin(null)
    },
    onHover: (target: RowTarget, on: boolean, pointerType: string): void => {
      const f = groupFocus(side, target)
      if (on) focus.hoverOn(f, pointerType)
      else focus.hoverOff(f)
    }
  })

  // a box tapped or clicked in 3D isolates its colour group (LCC-R18): its commodity in CARGO, its destination in
  // LOCATION; the same box again lets go (togglePin), and an empty spot unpins. A finger's second tap on the
  // isolated box selects it for a move inside the canvas, without a pick (LCC-R25)
  const pickBox = (boxId: string | null): void =>
    boxId === null
      ? focus.setPin(null)
      : focus.togglePin(colorBy === 'cargo' ? { kind: 'cargo', commodity: cargoOf.get(boxId) ?? '' } : { kind: 'dest', destId: destOf.get(boxId) ?? null })
  // a colour on screen means one thing: a pin made in the other mode goes
  const changeColorBy = (next: ColorBy): void => {
    if (next !== colorBy) focus.setPin(null)
    setColorBy(next)
  }

  // hovering or pinning a destination chip
  const destinationFocus = {
    onHover: (destId: string | null, on: boolean, pointerType: string): void =>
      on ? focus.hoverOn({ kind: 'dest', destId }, pointerType) : focus.hoverOff({ kind: 'dest', destId }),
    onToggle: (destId: string | null): void => focus.togglePin({ kind: 'dest', destId })
  }

  // near full, a box without a planned spot is the layout's packing limit, not an error (MP-R9)
  const aboardNow = activeContracts(state).reduce((n, c) => n + c.objectives.reduce((m, o) => m + (state.aboard[o.id] ?? 0), 0), 0)
  const arrivalLoad = index <= 0 ? aboardNow : (stops[index - 1]?.loadAfter ?? 0)
  const nearFull = plan.capacity !== null && stop !== undefined && Math.max(arrivalLoad, stop.loadAfter) >= 0.9 * plan.capacity

  const emptyText = activeContracts(state).length > 0 ? 'NO ROUTABLE STOPS' : 'NO ACTIVE CONTRACTS'

  // SHOW IN HOLD: the bar and the side panel while the done stop's pin holds
  const shownPastStop = pastStopActive && focus.pin?.kind === 'stop' ? pastStopView : null
  const boxesAboard = new Map<string, number>()
  for (const id of toggles.aboard) {
    const objectiveId = objectiveOf.get(id)
    if (objectiveId !== undefined) boxesAboard.set(objectiveId, (boxesAboard.get(objectiveId) ?? 0) + 1)
  }
  const pastStopPanel = shownPastStop && (
    <PastStopPanel view={shownPastStop} boxesAboard={boxesAboard} contracts={state.contracts} codes={codes} locationById={locationById} />
  )

  // UNDO and MORE ▾ (PARTIAL TURN-IN, ADJUST ABOARD) head the side column, in every state of the screen
  const sideTools = (
    <HoldSideTools
      onUndo={undoing.run}
      undoBusy={undoing.busy}
      {...(stop && {
        partial: { disabled: preview || !!heldStop || !step || unloadRows.length + loadRows.length === 0, onOpen: () => setDrawer('partial') }
      })}
      onAboard={() => setDrawer('aboard')}
    />
  )

  return (
    <div className="hold-screen hold-fixed">
      {stop && (
        <StopHeader
          stops={stops}
          index={index}
          nextIndex={nextIndex}
          locationById={locationById}
          heldAt={heldStop?.locationId ?? null}
          // ▶ on the next stop is STOP DONE behind the FINISH check (spec §3.1); a held stop was recorded already
          onFinish={heldStop ? undefined : disarmed ? ignoreFinish : complete}
          onSelect={(i) => {
            setOffset(i - nextIndex)
            setError(null)
            // a done stop's pin stays while browsing (P9): it lights what is still on view
            if (focus.pin?.kind !== 'stop') focus.setPin(null)
            setPhase('before')
          }}
        />
      )}
      <ErrorBanner text={error} onDismiss={() => setError(null)} />
      <UndoNotice text={undoing.info} onDismiss={undoing.clearInfo} />
      <DepartureCards
        departures={departures}
        nameOf={nameOf}
        busy={busy}
        onDone={(d: OpenDeparture) => sendStop(stopDoneCommands(ctx, { typed, index: d.index, ...(d.parts && { only: d.parts }) }), [])}
        onPartial={(d: OpenDeparture) => setFinish({ index: d.index, adjust: true, ...(d.parts && { only: d.parts }) })}
        onNotDone={(d: OpenDeparture) => void run(() => send({ type: 'departure.dismiss', origin: 'user', place: d.place }), 'The server rejected the answer')}
      />
      <LeftAtLines lines={leftAtLines(state, plan)} nameOf={nameOf} />
      {finish && finishStop && (
        <StopDonePanel
          key={`${finish.index}|${finishStop.locationId}|${finish.adjust}`}
          place={nameOf(finishStop.locationId)}
          rows={finishRows.map((r) => (finishShown[r.key] !== undefined ? { ...r, initial: finishShown[r.key]! } : r))}
          startAdjusting={finish.adjust}
          busy={busy}
          nothingToRecord={stopDoneCommands(ctx, { typed, index: finish.index, ...(finish.only && { only: finish.only }), ...(finishTicks && { checks: finishTicks }) }).length === 0}
          onConfirm={confirmFinish}
          onCancel={() => setFinish(null)}
          onSkip={skipFinish}
          armMs={FINISH_ARM_MS}
        />
      )}
      {shownPastStop && (
        <div className="banner amber past-stop-bar" role="status">
          <span>{loadedAtText(shownPastStop, locationById)}</span>
          <button type="button" className="touch-target" onClick={() => focus.setPin(null)}>
            CLEAR
          </button>
        </div>
      )}
      {asking && (
        <div className="banner amber" role="alert">
          <span>{asking.text}</span>
          <button type="button" className="touch-target" onClick={() => setAsk(null)}>
            DISMISS
          </button>
        </div>
      )}
      {plan.hold.warnings
        .filter((w) => !pending.isDismissed(w))
        .map((w) => (
          <div key={w} className="banner amber" role="alert">
            <span>{w}</span>
            <button type="button" className="touch-target" onClick={() => pending.dismiss(w)}>
              DISMISS
            </button>
          </div>
        ))}
      {heldStop && heldScene ? (
        <HeldStopView
          key={`${heldStop.locationId}|${heldStop.at}`}
          scene={heldScene}
          steps={overlaySteps(heldScene.work, letters, nameOf)}
          placeName={nameOf(heldStop.locationId)}
          onRelease={release}
          codes={codes}
          colorBy={colorBy}
          onColorBy={changeColorBy}
          cargoColors={cargoColors}
          locationById={locationById}
          letters={letters}
          canvas={plan.hold.hold ? { hold: shownHold ?? plan.hold.hold, view: preset ?? 'iso', direction: camera, onDirection: turnCamera, hologram: holoDrawn } : null}
          sideTools={sideTools}
        />
      ) : !stop ? (
        <>
          {sideTools}
          <section className="panel placeholder" aria-label={emptyText}>
            <p className="label">{emptyText}</p>
          </section>
          {pastStopPanel}
        </>
      ) : (
        <div className="hold-body">
          {/* hold cockpit: the 3D view fills the panel edge to edge; everything else floats over it and never resizes it (HWC-R7) */}
          <div className="hold-stage hold-cockpit panel">
            <div className="hold-viewport">
              {plan.hold.hold ? (
                <LazyHoldCanvas
                  hold={shownHold ?? plan.hold.hold}
                  placements={placements}
                  offGrid={offGridShown}
                  boxes={plan.hold.boxes}
                  codes={codes}
                  highlight={highlight}
                  dimOthers
                  selected={selected}
                  bright={bright}
                  fadeOthers={fadeOthers}
                  onDragging={focus.setDragging}
                  view={preset ?? 'iso'}
                  direction={camera}
                  onDirection={turnCamera}
                  onMoveBox={preview ? undefined : phase === 'before' ? moveBox : moveLoad}
                  movable={phase === 'after' ? (step?.load ?? []) : undefined}
                  stays={phase === 'after' ? stays : undefined}
                  hologram={holoDrawn}
                  colorBy={colorBy}
                  cargoColors={cargoColors}
                  onPickBox={pickBox}
                  insetTop={bandHeight ?? 0}
                />
              ) : (
                <p className="label hold-none">NO SHIP · CHECKLISTS ONLY</p>
              )}
              {/* the overlay lets drags through to the canvas; only its controls take the pointer */}
              <div className="hold-overlay">
                <div className="hold-overlay-head" ref={bandRef}>
                  <div className="hold-toolbar">
                    <div className="segmented hold-float" role="group" aria-label="Camera">
                      {VIEWS.map((v) => (
                        <button key={v.id} type="button" className={`touch-target ${preset === v.id ? 'on' : ''}`} aria-pressed={preset === v.id} onClick={() => turnCamera(v.direction)}>
                          {v.label}
                        </button>
                      ))}
                    </div>
                    <div className="segmented hold-float" role="group" aria-label="Hold phase">
                      <Tip help="hold.before" button>
                        <button type="button" className={`touch-target ${phase === 'before' ? 'on' : ''}`} aria-pressed={phase === 'before'} onClick={() => setPhase('before')}>
                          BEFORE
                        </button>
                      </Tip>
                      <Tip help="hold.after" button>
                        <button type="button" className={`touch-target ${phase === 'after' ? 'on' : ''}`} aria-pressed={phase === 'after'} onClick={() => setPhase('after')}>
                          AFTER LOADING
                        </button>
                      </Tip>
                    </div>
                    {holoEntry && (
                      <div className="hold-float">
                        <button type="button" className={`touch-target ${hologramOn ? 'on' : ''}`} aria-pressed={hologramOn} onClick={() => setHologramOn(!hologramOn)}>
                          HOLOGRAM · {hologramOn ? 'ON' : 'OFF'}
                        </button>
                      </div>
                    )}
                    {plan.hold.hold && (
                      <div className="hold-float">
                        <ColorBySwitch value={colorBy} onChange={changeColorBy} />
                      </div>
                    )}
                  </div>
                  {holoEntry && hologramOn && holoEntry.source === HOLO_SOURCE_ESTIMATE && (
                    <span className="label amber hold-holo-tag hold-float-line" role="status">
                      {HOLO_ESTIMATED}
                    </span>
                  )}
                  {holoNote && (
                    <span className="label hold-holo-source hold-float-line" role="status">
                      {holoNote}
                    </span>
                  )}
                  {fleetyards?.status === 'ok' && fleetyards.conflict && (
                    // the FRONT mark keeps the markup's bow, in every hologram state
                    <span className="label hold-holo-source hold-float-line" role="status">
                      {FLEETYARDS_BOW_CONFLICT}
                    </span>
                  )}
                  {!holoEntry && holoCalibration && plan.hold.hold && (
                    <span className="label hold-holo-none hold-float-line" role="status">
                      {NO_HOLOGRAM}
                    </span>
                  )}
                  {!preview && plan.hold.hold && canMoveSome && (
                    <p className="label hold-hint hold-float-line">{touchOnly ? 'TAP A BOX, THEN ITS NEW SPOT' : 'DRAG A BOX TO WHERE YOU PUT IT'}</p>
                  )}
                  {/* what is inside the boxes on view; none without a ship */}
                  {plan.hold.hold && (
                    <CargoChips
                      entries={holdCargo(shownBoxes, plan.hold.boxes, codes)}
                      pinned={focus.pin?.kind === 'cargo' ? focus.pin.commodity : undefined}
                      onHover={(commodity, on, pointerType) => (on ? focus.hoverOn({ kind: 'cargo', commodity }, pointerType) : focus.hoverOff({ kind: 'cargo', commodity }))}
                      onToggle={(commodity) => focus.togglePin({ kind: 'cargo', commodity })}
                      colorBy={colorBy}
                      colors={cargoColors}
                      onColorBy={changeColorBy}
                      colorSwitch={false}
                    />
                  )}
                </div>
                {/* the destination legend, on the right, only while colour means destination */}
                <div className="hold-overlay-right">
                  {plan.hold.hold && colorBy === 'location' && (
                    <DestinationChips
                      entries={holdLegend(shownBoxes, plan.hold.boxes, locationById, letters, nextDrop(stops, plan.hold.steps, index, shownIds))}
                      pinned={focus.pin?.kind === 'dest' ? focus.pin.destId : undefined}
                      {...destinationFocus}
                    />
                  )}
                </div>
                <div className="hold-overlay-foot">
                  {/* the lines coming and going with box moves never resize the canvas (HWC-R7) */}
                  {step && arrival && <HoldIssues blocked={blockedLines} unplaced={unplacedOf(arrival, step).map(info)} nearFull={nearFull} />}
                  {holoEntry && hologramOn && holoEntry.source === HOLO_SOURCE_FLEETYARDS && (
                    <span className="label hold-holo-source hold-grids-source" role="status">
                      {fleetyardsTag(holoEntry, shipHold)}
                    </span>
                  )}
                </div>
                {plan.hold.hold && <HoldLegend />}
              </div>
            </div>
          </div>
          <div className="hold-side">
            {sideTools}
            {pastStopPanel}
            {asks.map((leg) => (
              <ScuHereCard
                key={leg.legId}
                leg={leg}
                typed={typedHere[leg.legId]}
                busy={busy}
                focusRequest={asking && leg.legId === awaiting[0]?.legId ? asking.n : 0}
                onType={(scu) => drafts.type(leg.legId, scu)}
                onConfirm={(scu) => confirmLeg(leg, scu, stop)}
                onNoneHere={() => noneHere(leg, stop)}
              />
            ))}
            {(['UNLOAD HERE', 'LOAD HERE'] as const).map((title) => {
              const side = title === 'UNLOAD HERE' ? 'unload' : 'load'
              return (
                <StopChecklist
                  key={title}
                  title={title}
                  groups={side === 'unload' ? unloadGroups : loadGroups}
                  codes={codes}
                  checked={new Set(checks[side])}
                  disabled={preview}
                  selected={selected}
                  onToggle={(id) => setChecks({ ...checks, [side]: toggled(checks[side], id) })}
                  onToggleGroup={(ids) => setChecks({ ...checks, [side]: toggleGroup(checks[side], ids) })}
                  onSelect={select}
                  onOpenContract={openContractDetail}
                  offGrid={toggles}
                  {...listFocus(side)}
                />
              )
            })}
            <OffGridList rows={offGridRows} moveBack={moveBackRows} codes={codes} selected={selected} onSelect={select} toggles={toggles} />
            {!preview && (
              // at the foot of the side column, always on view while the lists scroll
              <div className="hold-side-foot">
                <button type="button" className="primary touch-target stop-complete" disabled={busy || disarmed || finish !== null} onClick={complete}>
                  STOP COMPLETE →
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      {drawer === 'partial' && <PartialTurnIn unload={unloadRows} load={loadRows} checks={checks} onChange={setChecks} onClose={() => setDrawer(null)} />}
      {drawer === 'aboard' && <AdjustAboard state={state} locationById={locationById} onSet={setAboard} onClose={() => setDrawer(null)} />}
    </div>
  )
}
