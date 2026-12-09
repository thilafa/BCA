import type { HeldStop, StopWork, WorkBox } from '@core/hold/stopWork'
import { arrivalOf, stopWork } from '@core/hold/stopWork'
import type { BoxPlacement, HoldBox, HoldView } from '@core/hold/types'
import { OFFGRID_BAY } from '@core/hold/types'
import type { AppState } from '@core/model/types'
import type { PlanView } from '@core/plan/buildPlan'
import type { ViewState } from '@shared/protocol'
import { letterOf } from '../components/hold/dropGroups'

/** Where the boxes sit in one phase of a stop. */
export interface ScenePhase {
  placements: BoxPlacement[]
  offGrid: BoxPlacement[]
}

/** The stop the overlay (and the Hold screen) shows, with the hold before and after its work. */
export interface OverlayScene {
  /** the stop shown: the held stop's place, else the route's next stop; null with no stop */
  locationId: string | null
  held: boolean
  work: StopWork | null
  /** the hold as on arrival (UNLOAD step) */
  before: ScenePhase
  /** the hold once the stop's loads are in (destination steps) */
  after: ScenePhase
  boxes: HoldBox[]
}

const phaseOf = (p: ScenePhase): ScenePhase => ({ placements: p.placements, offGrid: p.offGrid })

const sameSpot = (a: BoxPlacement, b: BoxPlacement): boolean => a.bayId === b.bayId && a.x === b.x && a.y === b.y && a.z === b.z

/** A phase with the held boxes put at their recorded spots, any live box on one of those spots taken out first. */
function withHeld(phase: ScenePhase, held: readonly WorkBox[]): ScenePhase {
  const spots = held.flatMap((b) => (b.placement ? [b.placement] : []))
  const free = (p: BoxPlacement): boolean => !spots.some((s) => sameSpot(s, p))
  return {
    placements: [...phase.placements.filter(free), ...held.flatMap((b) => (b.placement && !b.offGrid ? [b.placement] : []))],
    offGrid: [...phase.offGrid.filter(free), ...held.flatMap((b) => (b.placement && b.offGrid ? [b.placement] : []))]
  }
}

/**
 * The held work as the scene shows it: boxes whose spot names a bay the hold no longer has (or with no ship) left out,
 * the others renamed `held:<id>` (a repeated id `held:<id>~2`, `~3`…, counted across unloads and loads).
 */
function heldWork(work: StopWork, hold: HoldView['hold']): StopWork {
  const bays = new Set(hold ? [...hold.bays.map((b) => b.id), OFFGRID_BAY] : [])
  const kept = (b: WorkBox): boolean => hold !== null && (b.placement === null || bays.has(b.placement.bayId))
  const seen = new Map<string, number>()
  const rename = <T extends WorkBox>(b: T): T => {
    const n = (seen.get(b.id) ?? 0) + 1
    seen.set(b.id, n)
    const id = n === 1 ? `held:${b.id}` : `held:${b.id}~${n}`
    return { ...b, id, placement: b.placement ? { ...b.placement, boxId: id } : null }
  }
  const unload = work.unload.filter(kept).map(rename)
  const load = work.load.filter(kept).map(rename)
  return { locationId: work.locationId, unload, load }
}

const holdBoxOf = (b: WorkBox): HoldBox => ({ id: b.id, size: b.size, objectiveId: b.objectiveId, contractId: b.contractId, destId: b.destId, commodity: b.commodity })

/** The stop to draw: the held stop over the hold as it is now, else the route's next stop. */
export function overlayScene(held: HeldStop | null, plan: Pick<PlanView, 'stops' | 'hold'>): OverlayScene {
  const next = plan.stops[0]?.locationId ?? null
  const live = (): { before: ScenePhase; after: ScenePhase } => {
    if (next === null) return { before: phaseOf(plan.hold.initial), after: phaseOf(plan.hold.initial) }
    const before = phaseOf(arrivalOf(plan.hold, 0))
    const step = plan.hold.steps[0]
    return { before, after: step ? phaseOf(step) : before }
  }
  if (!held) return { locationId: next, held: false, work: stopWork(plan), ...live(), boxes: plan.hold.boxes }

  const here = next === held.locationId
  const base = here ? live() : { before: phaseOf(plan.hold.initial), after: phaseOf(plan.hold.initial) }
  const mine = heldWork(held.work, plan.hold.hold)
  const liveWork = here ? stopWork(plan) : null
  // the live unloads are pulled after the held ones: their pull order goes on from them, so every badge is unique
  const liveUnload = (liveWork?.unload ?? []).map((b) => ({ ...b, order: b.order + mine.unload.length }))
  return {
    locationId: held.locationId,
    held: true,
    work: liveWork ? { locationId: held.locationId, unload: [...mine.unload, ...liveUnload], load: [...mine.load, ...liveWork.load] } : mine,
    before: withHeld(base.before, mine.unload),
    after: withHeld(base.after, mine.load),
    boxes: [...plan.hold.boxes, ...mine.unload.map(holdBoxOf), ...mine.load.map(holdBoxOf)]
  }
}

/** One step of the card: everything that comes off here, or the boxes loaded here for one destination. */
export interface OverlayStep {
  key: string
  kind: 'unload' | 'load'
  title: string
  lines: string[]
  /** each line's commodity (`commodities[i]` is `lines[i]`'s), for the cargo mark drawn before it */
  commodities: string[]
  footer: string
  destId: string | null
  boxIds: string[]
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`
const scuOf = (boxes: readonly WorkBox[]): number => boxes.reduce((n, b) => n + b.size, 0)

/**
 * `Titanium · 2 × 32 · 1 × 8 SCU`: one line per commodity, in first-appearance order, sizes largest first; beside
 * them, each line's commodity.
 */
function commodityLines(boxes: readonly WorkBox[]): Pick<OverlayStep, 'lines' | 'commodities'> {
  const sizes = new Map<string, Map<number, number>>()
  for (const b of boxes) {
    const per = sizes.get(b.commodity) ?? new Map<number, number>()
    per.set(b.size, (per.get(b.size) ?? 0) + 1)
    sizes.set(b.commodity, per)
  }
  const lines = [...sizes].map(([commodity, per]) => {
    const parts = [...per].sort((a, b) => b[0] - a[0]).map(([size, n]) => `${n} × ${size}`)
    return `${commodity} · ${parts.join(' · ')} SCU`
  })
  return { lines, commodities: [...sizes.keys()] }
}

/**
 * The steps of a stop: UNLOAD when anything comes off, then one step per destination of the loads, the destination
 * dropped last first (the reverse of `letters`' order), unknown destination last.
 */
export function overlaySteps(work: StopWork | null, letters: ReadonlyMap<string, string>, nameOf: (locationId: string) => string): OverlayStep[] {
  if (!work) return []
  const steps: OverlayStep[] = []
  if (work.unload.length > 0) {
    steps.push({
      key: 'unload',
      kind: 'unload',
      title: `UNLOAD · ${count(work.unload.length, 'BOX', 'BOXES')}`,
      lines: [],
      commodities: [],
      footer: `${scuOf(work.unload)} SCU`,
      destId: null,
      boxIds: work.unload.map((b) => b.id)
    })
  }
  const groups = new Map<string, WorkBox[]>()
  for (const b of work.load) groups.set(b.destId ?? '', [...(groups.get(b.destId ?? '') ?? []), b])
  const rank = new Map([...letters.keys()].map((id, i) => [id, i]))
  // descending letter rank; a destination without a letter after the lettered ones, unknown last
  const at = (key: string): number => (key === '' ? -2 : (rank.get(key) ?? -1))
  const ordered = [...groups].sort((a, b) => at(b[0]) - at(a[0]))
  for (const [key, boxes] of ordered) {
    const destId = key === '' ? null : key
    const contracts = new Set(boxes.map((b) => b.contractId || b.objectiveId)).size
    steps.push({
      key: `load:${key}`,
      kind: 'load',
      title: `${letterOf(letters, destId)} · ${(destId === null ? 'Unknown destination' : nameOf(destId)).toUpperCase()}`,
      ...commodityLines(boxes),
      footer: `${count(contracts, 'CONTRACT', 'CONTRACTS')} · ${scuOf(boxes)} SCU`,
      destId,
      boxIds: boxes.map((b) => b.id)
    })
  }
  return steps
}

/** What the canvas draws for step `index`: the phase, the boxes marked (id → badge text) and the ones lit. */
export function stepCanvas(scene: OverlayScene, steps: readonly OverlayStep[], index: number): ScenePhase & { highlight: Record<string, string>; bright: string[] } {
  const step = steps[index]
  if (!step) return { ...phaseOf(scene.after), highlight: {}, bright: [] }
  if (step.kind === 'unload') {
    const highlight = Object.fromEntries((scene.work?.unload ?? []).filter((b) => step.boxIds.includes(b.id)).map((b) => [b.id, String(b.order)]))
    return { ...phaseOf(scene.before), highlight, bright: [...step.boxIds] }
  }
  const highlight = Object.fromEntries((scene.work?.load ?? []).map((b) => [b.id, '']))
  return { ...phaseOf(scene.after), highlight, bright: [...step.boxIds] }
}

/** The selected step: ticks counted from `base`, wrapping both ways; 0 with no steps. */
export function stepIndex(ticks: number, base: number, count: number): number {
  if (count === 0) return 0
  return (((ticks - base) % count) + count) % count
}

/**
 * Where the card is (spec stop-advance §2.6, §3.1): a step, or — one press past the last step — the FINISH check of
 * the next stop (`canFinish`: there is one, and it is not a held stop already recorded). Presses never wrap: past the
 * first step or the check they are dropped by moving `base` (the anchor to store). `confirm`: a press past the check,
 * its DONE AS PLANNED. With no steps, slot 0 shows none and slot 1 is the check.
 */
export function cardSlot(ticks: number, base: number, count: number, canFinish: boolean): { index: number; finish: boolean; base: number; confirm: boolean } {
  const check = Math.max(count, 1)
  const last = canFinish ? check : Math.max(count - 1, 0)
  let pos = ticks - base
  let anchor = base
  let confirm = false
  if (pos < 0) {
    anchor = ticks
    pos = 0
  } else if (pos > last) {
    confirm = canFinish
    anchor = ticks - last
    pos = last
  }
  const finish = canFinish && pos === check
  return { index: Math.min(pos, Math.max(count - 1, 0)), finish, base: anchor, confirm }
}

/**
 * AT: the held stop, else the current location unless a quantum arrival came after it. NEXT: the route's next stop, as
 * Route names it (spec stop-advance §2.6); AT is left out when it is that stop.
 */
export function barPlaces(state: Pick<AppState, 'currentLocation'>, plan: Pick<PlanView, 'stops'>, view: ViewState | null): { at: string | null; next: string | null } {
  const here = view?.held?.locationId ?? (view?.arrivedSince ? null : state.currentLocation)
  const next = plan.stops[0]?.locationId ?? null
  return { at: here === next ? null : here, next }
}

/** `AT EVERUS HARBOR · NEXT ▸ RUIN STATION`, `NEXT ▸ RUIN STATION` or `NO ROUTE`, from display names. */
export function barText(at: string | null, next: string | null): string {
  if (next === null) return 'NO ROUTE'
  return (at === null ? `NEXT ▸ ${next}` : `AT ${at} · NEXT ▸ ${next}`).toUpperCase()
}

/** A piece of the overlay; all fractions of the display (`x` its centre, `y` its top). */
export interface PieceBox {
  x: number
  y: number
  width: number
  height: number
}

export const CARD_SIZES = { S: 0.16, M: 0.22, L: 0.3 } as const
export const CARD_MIN = 0.12
export const CARD_MAX = 0.45

const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v))

/**
 * A piece kept fully on the display: its width within bounds, then its centre and top inside. A height that is not a
 * finite number (not measured) counts as 0.
 */
export function clampPiece(piece: PieceBox, minWidth = 0, maxWidth = 1): PieceBox {
  const width = Number.isFinite(piece.width) ? clamp(piece.width, minWidth, maxWidth) : minWidth
  const height = Number.isFinite(piece.height) ? piece.height : 0
  const x = Number.isFinite(piece.x) ? clamp(piece.x, width / 2, 1 - width / 2) : 0.5
  const y = Number.isFinite(piece.y) ? clamp(piece.y, 0, Math.max(0, 1 - height)) : 0
  return { x, y, width, height }
}
