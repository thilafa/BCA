// Adapted from SuperCargo (MIT) — src/shared/box.ts (calculateBoxes)
import type { Ship } from '../data/reference'
import { BOX_DIMS } from '../hold/boxGeometry'
import { legsToCollect } from '../model/legs'
import { BOX_SIZES } from '../model/types'
import type { Contract, Objective } from '../model/types'

/**
 * Splits `scu` into box sizes, largest first. Only sizes that are allowed and not
 * larger than `maxBoxSize` are used. A remainder smaller than the smallest usable
 * size is rounded up to one box of that size, so no cargo is ever left behind.
 */
export function splitIntoBoxes(scu: number, maxBoxSize: number, allowedSizes: readonly number[]): number[] {
  const sizes = allowedSizes.filter((s) => s <= maxBoxSize).sort((a, b) => b - a)
  const boxes: number[] = []
  let remaining = Number.isFinite(scu) ? Math.max(0, Math.floor(scu)) : 0
  if (sizes.length === 0) return boxes

  for (const size of sizes) {
    while (remaining >= size) {
      boxes.push(size)
      remaining -= size
    }
  }
  if (remaining > 0) boxes.push(sizes[sizes.length - 1])
  return boxes
}

/**
 * Box sizes the ship accepts that the hold planner knows the shape of (BOX_DIMS); every known size
 * when the ship lists none of those. MISC Hull B lists 6 and 12 SCU containers, which have no
 * known dimensions: its cargo is split into the other sizes instead.
 */
export function allowedBoxSizes(ship: Ship | null): number[] {
  const known = (ship?.containerSizes ?? []).filter((s) => BOX_DIMS[s] !== undefined)
  return known.length > 0 ? known : [...BOX_SIZES]
}

/** Largest box a contract's cargo is split into: the contract limit, capped by the ship's largest. */
export function maxBoxFor(contract: Contract, allowed: readonly number[]): number {
  return Math.min(contract.maxBoxSize ?? 32, Math.max(...allowed))
}

/**
 * Whether the kept sizes of an objective's boxes aboard (AppState.aboardBoxes) still describe them: they sum to the
 * aboard SCU and every size is one the ship accepts within the contract's box limit (HC-R1). Otherwise the aboard SCU
 * is split as one total (a file saved before the list, a count edit the list no longer matches, a ship switch or a box
 * limit edit that makes a size illegal).
 */
export function keptSizesValid(sizes: readonly number[], aboardScu: number, contract: Contract, ship: Ship | null): boolean {
  const allowed = allowedBoxSizes(ship)
  const max = maxBoxFor(contract, allowed)
  let sum = 0
  for (const size of sizes) {
    if (!allowed.includes(size) || size > max) return false
    sum += size
  }
  return sum === aboardScu
}

/**
 * An objective's boxes. Delivered and aboard boxes are the objective's own, ids
 * `${objectiveId}#${k}` with k indexing `sizes`; waiting boxes belong to a pickup leg, ids
 * `${legId}#${k}` with k indexing that leg's `sizes`.
 */
export interface ObjectiveBoxes {
  /** box sizes (SCU): the delivered segment, then the aboard segment */
  sizes: number[]
  /** index ranges [from, to) of each segment in `sizes` */
  delivered: [number, number]
  aboard: [number, number]
  /** the waiting cargo of every leg with some left to collect (legsToCollect), in leg order */
  waitingByLeg: { legId: string; sizes: number[] }[]
}

/**
 * The one rule mapping an objective's SCU counts onto boxes, shared by the route plan, the hold view
 * and the reducer: delivered SCU, aboard SCU and each leg's waiting SCU (legsToCollect) are split on
 * their own with the same size rule (splitIntoBoxes), so every segment lies on box boundaries and the
 * route plan's aboard and waiting lines are exactly the hold's boxes. The aboard segment takes the kept
 * sizes (`aboardSizes`, AppState.aboardBoxes) instead when they are valid (keptSizesValid): boxes aboard
 * never change size (HC-R1).
 *
 * Ids are positional (delivered boxes first, then aboard; each leg's waiting boxes from 0), so they
 * change when the counts do: the reducer re-keys confirmed placements and pins onto the new ids
 * (model/boxIdentity).
 */
export function objectiveBoxes(
  objective: Objective,
  contract: Contract,
  ship: Ship | null,
  deliveredScu: number,
  aboardScu: number,
  collected: Readonly<Record<string, number>>,
  aboardSizes?: readonly number[]
): ObjectiveBoxes {
  const allowed = allowedBoxSizes(ship)
  const max = maxBoxFor(contract, allowed)
  const split = (scu: number): number[] => splitIntoBoxes(scu, max, allowed)
  const delivered = split(deliveredScu)
  const aboard = aboardSizes && keptSizesValid(aboardSizes, aboardScu, contract, ship) ? [...aboardSizes] : split(aboardScu)
  const d = delivered.length
  const a = d + aboard.length
  const waitingByLeg = legsToCollect(objective, collected, deliveredScu + aboardScu).map((l) => ({ legId: l.leg.id, sizes: split(l.scu) }))
  return { sizes: [...delivered, ...aboard], delivered: [0, d], aboard: [d, a], waitingByLeg }
}

/** `${objectiveId}#${k}` for an aboard or delivered box, `${legId}#${k}` for a waiting one */
export const boxIdOf = (ownerId: string, k: number): string => `${ownerId}#${k}`

const LEG_OF = /^(.+)~[pu](?:0|[1-9]\d*)$/

/**
 * Splits a box id: `${objectiveId}#${k}` (legId null) or a waiting box `${legId}#${k}`, whose leg id
 * is `${objectiveId}~p${N}` or `${objectiveId}~u${N}`. Null when it is in neither form.
 */
export function parseBoxId(boxId: string): { objectiveId: string; legId: string | null; index: number } | null {
  const m = /^(.+)#(\d+)$/.exec(boxId)
  if (!m) return null
  const owner = m[1]!
  const leg = LEG_OF.exec(owner)
  return { objectiveId: leg ? leg[1]! : owner, legId: leg ? owner : null, index: Number(m[2]) }
}
