/**
 * Past stops (spec 2026-12-07-past-stops §5–6): what a completed stop of the current run moved, what became of the
 * cargo picked up there, and which objectives it loaded (the hold's SHOW IN HOLD pin). Pure; derived from `run.stops`
 * and the contracts as they are now.
 *
 * A stop's `moves` (per objective) are trusted only when they and its `cargo` account for each other exactly: per
 * recorded contract and side, the moves (stale ones included) add up to the cargo entry's SCU, and no move lacks a
 * cargo entry. A move whose objective no longer exists then counts but shows nothing. Otherwise (a stop recorded before
 * moves existed, or one merged into after the upgrade) it falls back to the legacy rule (P3):
 * a cargo entry resolves to its contract's only objective with a pickup leg at the stop's place (pick) or its
 * destination there (drop); none or several leave it unresolved, and an unresolved pick hides SHOW IN HOLD.
 */
import { soleLeg } from './legs'
import type { AppState, Contract, Objective, StopRecord } from './types'

export interface PastLine {
  side: 'pick' | 'drop'
  contractId: string
  /** null: legacy stop whose contract has several (or no) objectives at this place */
  objectiveId: string | null
  commodity: string | null
  scu: number
  boxes: number
  /** pick: the objective's destination; drop: the place it was picked up (latest earlier pick stop of that objective, else its sole leg's location); null unknown */
  other: string | null
}

export interface PastDelivery {
  place: string | null
  at: string
  scu: number
  boxes: number
}

export interface PastAfter {
  objectiveId: string
  commodity: string
  pickedHereScu: number
  /** all picks of this objective in the run; > pickedHereScu ⇒ partial */
  pickedTotalScu: number
  /** drops of this objective at later stops, in order */
  delivered: PastDelivery[]
  /** state.aboard[objectiveId] ?? 0 */
  aboardScu: number
}

export interface PastStopView {
  /** position in run.stops */
  index: number
  place: string | null
  at: string
  lines: PastLine[]
  /** one per objective picked up here */
  after: PastAfter[]
  /** objectives picked up here (the hold pin); [] ⇒ SHOW IN HOLD hidden */
  objectiveIds: string[]
}

type PastState = Pick<AppState, 'run' | 'contracts' | 'aboard'>

/** one movement of a stop, attributed to an objective when it can be */
interface Entry {
  side: 'pick' | 'drop'
  contractId: string
  objectiveId: string | null
  scu: number
  boxes: number
}

type Owners = Map<string, { contract: Contract; objective: Objective }>

function ownersOf(contracts: Record<string, Contract>): Owners {
  const owners: Owners = new Map()
  for (const contract of Object.values(contracts)) {
    for (const objective of contract.objectives) owners.set(objective.id, { contract, objective })
  }
  return owners
}

/** SCU per recorded contract and side */
function sums(list: readonly { contractId: string; side: 'pick' | 'drop'; scu: number }[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const x of list) out.set(`${x.contractId}/${x.side}`, (out.get(`${x.contractId}/${x.side}`) ?? 0) + x.scu)
  return out
}

/**
 * The stop's moves of objectives that still exist, or null when its moves (all of them, stale ones included, by their
 * recorded contract and side) and its cargo do not account for each other exactly: the legacy rule applies then.
 */
function trustedMoves(stop: StopRecord, owners: Owners): Entry[] | null {
  if (!stop.moves) return null
  const moved = sums(stop.moves)
  const carried = sums(stop.cargo)
  if (moved.size !== carried.size) return null
  for (const [key, scu] of carried) if (moved.get(key) !== scu) return null
  return stop.moves.flatMap((m): Entry[] => {
    const owner = owners.get(m.objectiveId)
    return owner ? [{ side: m.side, contractId: owner.contract.id, objectiveId: m.objectiveId, scu: m.scu, boxes: m.boxes }] : []
  })
}

/** P3: a cargo entry's objective, when exactly one objective of its contract is at the stop's place on that side */
function legacyEntries(stop: StopRecord, contracts: Record<string, Contract>): Entry[] {
  return stop.cargo.flatMap((c): Entry[] => {
    const contract = contracts[c.contractId]
    if (!contract) return []
    const here = stop.place === null
      ? []
      : contract.objectives.filter((o) => (c.side === 'pick' ? o.pickups.some((l) => l.location === stop.place) : o.destination === stop.place))
    const objectiveId = here.length === 1 ? here[0]!.id : null
    return [{ side: c.side, contractId: c.contractId, objectiveId, scu: c.scu, boxes: c.boxes }]
  })
}

function entriesOf(stop: StopRecord, contracts: Record<string, Contract>, owners: Owners): Entry[] {
  return trustedMoves(stop, owners) ?? legacyEntries(stop, contracts)
}

const sumScu = (entries: readonly Entry[]): number => entries.reduce((s, e) => s + e.scu, 0)

export function pastStopView(state: PastState, index: number): PastStopView | null {
  const run = state.run
  if (!run || !Number.isInteger(index) || index < 0 || index >= run.stops.length) return null
  const owners = ownersOf(state.contracts)
  const all = run.stops.map((s) => entriesOf(s, state.contracts, owners))
  const stop = run.stops[index]!
  const mine = all[index]!

  /** where an objective delivered here was picked up */
  const pickedAt = (objective: Objective): string | null => {
    for (let k = index - 1; k >= 0; k--) {
      if (all[k]!.some((e) => e.side === 'pick' && e.objectiveId === objective.id)) return run.stops[k]!.place
    }
    return soleLeg(objective)?.location ?? null
  }

  const lines: PastLine[] = mine.map((e) => {
    const objective = e.objectiveId === null ? null : owners.get(e.objectiveId)!.objective
    const other = objective === null ? null : e.side === 'pick' ? objective.destination : pickedAt(objective)
    return {
      side: e.side,
      contractId: e.contractId,
      objectiveId: e.objectiveId,
      commodity: objective?.commodity ?? null,
      scu: e.scu,
      boxes: e.boxes,
      other
    }
  })

  const picks = mine.filter((e) => e.side === 'pick')
  const pickedIds = [...new Set(picks.flatMap((e) => (e.objectiveId === null ? [] : [e.objectiveId])))]
  const after: PastAfter[] = pickedIds.map((id) => {
    const delivered: PastDelivery[] = []
    for (let k = index + 1; k < run.stops.length; k++) {
      const drops = all[k]!.filter((e) => e.side === 'drop' && e.objectiveId === id)
      if (drops.length === 0) continue
      const later = run.stops[k]!
      delivered.push({ place: later.place, at: later.at, scu: sumScu(drops), boxes: drops.reduce((s, e) => s + e.boxes, 0) })
    }
    return {
      objectiveId: id,
      commodity: owners.get(id)!.objective.commodity,
      pickedHereScu: sumScu(picks.filter((e) => e.objectiveId === id)),
      pickedTotalScu: sumScu(all.flatMap((entries) => entries.filter((e) => e.side === 'pick' && e.objectiveId === id))),
      delivered,
      aboardScu: state.aboard[id] ?? 0
    }
  })

  const objectiveIds = picks.some((e) => e.objectiveId === null) ? [] : pickedIds
  return { index, place: stop.place, at: stop.at, lines, after, objectiveIds }
}

/**
 * Which done stop a screen holds open (Route detail, SHOW IN HOLD): its position in run.stops and when it was recorded.
 * The position alone can name another stop once the list shifts (UNDO, a contract removed, an archive).
 */
export interface PastStopRef {
  index: number
  at: string
}

/** the view of the done stop a screen holds, live from the state; null once that stop is gone or another took its place */
export function livePastStopView(state: PastState | null, ref: PastStopRef | null): PastStopView | null {
  if (!state || !ref || state.run?.stops[ref.index]?.at !== ref.at) return null
  return pastStopView(state, ref.index)
}
