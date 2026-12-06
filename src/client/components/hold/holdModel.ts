import type { Ship } from '@core/data/reference'
import type { BoxPlacement, HoldBox } from '@core/hold/types'
import { legAmounts, legsToCollect } from '@core/model/legs'
import type { AppState } from '@core/model/types'
import { allowedBoxSizes, maxBoxFor } from '@core/plan/boxes'
import type { PlanStop } from '@core/plan/buildPlan'

// the stop-completion batches live in core, where the main process builds them too (AUTOMATIC log confirmation)
export { allChecked, confirmLegCommands, stopCompleteCommands, type StopChecks, type StopContext } from '@core/plan/stopCommands'

/** A pickup leg the stop asks SCU HERE? about. */
export interface ScuHereLeg {
  objectiveId: string
  legId: string
  contractId: string
  /** contract title */
  contract: string
  commodity: string
  /** prefilled: what is planned at the leg (its estimate or deduced amount) */
  scu: number
  kind: 'estimated' | 'deduced'
  /** the most the leg can hold without going past the objective total */
  max: number
  scuTotal: number
  /** the contract's largest box: the stepper's big step */
  maxBox: number
}

/**
 * The pickup legs the stop loads (a pick line with that leg) whose amount is not known and where
 * nothing was collected yet, on active contracts in acceptance order: each is asked SCU HERE? there.
 * Another visit to the leg's place asks nothing (M-1), except for a leg with nothing planned to
 * collect anywhere (deduced 0), asked at its place's visits as NOTHING LEFT TO COLLECT?.
 */
export function scuHereLegs(state: AppState, stop: Pick<PlanStop, 'locationId' | 'picks'>, ships: readonly Ship[]): ScuHereLeg[] {
  const loadedHere = new Set(stop.picks.flatMap((l) => (l.legId !== null ? [l.legId] : [])))
  const allowed = allowedBoxSizes(ships.find((s) => s.name === state.shipName) ?? null)
  const contracts = Object.values(state.contracts)
    .filter((c) => c.status === 'active')
    .sort((a, b) => a.acceptedAt.localeCompare(b.acceptedAt))
  return contracts.flatMap((c) =>
    c.objectives.flatMap((o) => {
      const moved = (state.aboard[o.id] ?? 0) + (state.delivered[o.id] ?? 0)
      const amounts = legAmounts(o)
      const toCollect = legsToCollect(o, state.collected, moved)
      return o.pickups.flatMap((l, i): ScuHereLeg[] => {
        if (l.location !== stop.locationId || l.scu !== null || (state.collected[l.id] ?? 0) > 0) return []
        const planned = toCollect.find((t) => t.leg.id === l.id)
        if (!loadedHere.has(l.id) && (planned?.scu ?? 0) > 0) return []
        const estimated = amounts[i]!.kind === 'estimated' || (planned?.trimmed ?? false)
        const others = o.pickups.reduce((n, x) => (x.id === l.id ? n : n + (x.scu ?? 0)), 0)
        return [
          {
            objectiveId: o.id,
            legId: l.id,
            contractId: c.id,
            contract: c.title,
            commodity: o.commodity,
            scu: planned?.scu ?? 0,
            kind: estimated ? 'estimated' : 'deduced',
            max: Math.max(0, Math.min(o.scuTotal - others, o.scuTotal - moved)),
            scuTotal: o.scuTotal,
            maxBox: maxBoxFor(c, allowed)
          }
        ]
      })
    })
  )
}

/** what a STOP button says when a pickup it loads has only an estimate and no amount entered (MP-R27) */
export const ENTER_SCU_HERE = 'ENTER SCU HERE FIRST'

/** a typed SCU HERE? amount the reducer would refuse: more than the contract total allows at this leg */
export const typedInvalid = (leg: ScuHereLeg, typed: number | undefined): boolean => typed !== undefined && typed > leg.max

/**
 * The SCU HERE? legs a STOP button cannot complete the stop without (MP-R27): legs the stop loads
 * whose amount is only an estimate and that the owner has not typed. A deduced amount is not an
 * estimate (it follows from the known legs), so STOP COMPLETE may record it.
 */
export function legsAwaitingScu(asks: readonly ScuHereLeg[], stop: Pick<PlanStop, 'picks'>, typed: Readonly<Record<string, number>>): ScuHereLeg[] {
  return asks.filter((l) => l.kind === 'estimated' && typed[l.legId] === undefined && stop.picks.some((p) => p.legId === l.legId))
}

/** the typed amounts of the asked legs: what STOP COMPLETE records as CONFIRM would (MP-R26) */
export const typedFor = (asks: readonly ScuHereLeg[], typed: Readonly<Record<string, number>>): Record<string, number> =>
  Object.fromEntries(asks.flatMap((l) => (typed[l.legId] !== undefined ? [[l.legId, typed[l.legId]!]] : [])))

/** What one pad (bay) holds, for its chip: its drop places, a null for boxes whose destination is unknown. */
export interface PadDestinations {
  bayId: string
  places: (string | null)[]
}

/**
 * One entry per bay holding boxes, in the order the bays first appear in the placements: each bay's distinct drop
 * places in drop order (`order`: destination ids, the drop letters' order), then places without a letter as they
 * come, then an unknown destination (or a box the view does not list) last. An empty bay gives no entry.
 */
export function padDestinations(step: { placements: readonly BoxPlacement[] }, boxes: readonly HoldBox[], order: Iterable<string> = []): PadDestinations[] {
  const destOf = new Map(boxes.map((b) => [b.id, b.destId]))
  const rank = new Map([...order].map((id, i) => [id, i]))
  const byBay = new Map<string, (string | null)[]>()
  for (const p of step.placements) {
    const places = byBay.get(p.bayId) ?? []
    const place = destOf.get(p.boxId) ?? null
    if (!places.includes(place)) places.push(place)
    byBay.set(p.bayId, places)
  }
  const at = (place: string | null): number => (place === null ? rank.size + 1 : (rank.get(place) ?? rank.size))
  // a stable sort keeps first appearance among places of the same rank
  return [...byBay].map(([bayId, places]) => ({ bayId, places: [...places].sort((a, b) => at(a) - at(b)) }))
}
