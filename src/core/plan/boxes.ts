// Adapted from SuperCargo (MIT) — src/shared/box.ts (calculateBoxes)
import type { Ship } from '../data/reference'
import { BOX_DIMS } from '../hold/boxGeometry'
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

/** An objective's boxes; box ids are `${objectiveId}#${k}`, k indexing `sizes`. */
export interface ObjectiveBoxes {
  /** box sizes (SCU): the delivered segment, then the aboard segment, then the waiting segment */
  sizes: number[]
  /** index ranges [from, to) of each segment in `sizes` */
  delivered: [number, number]
  aboard: [number, number]
  waiting: [number, number]
}

/**
 * The one rule mapping an objective's SCU counts onto boxes, shared by the route plan, the hold view
 * and the reducer: delivered SCU, aboard SCU and waiting SCU (total − delivered − aboard) are each
 * split on their own with the same size rule (splitIntoBoxes), so every segment lies on box
 * boundaries and the route plan's aboard and waiting lines are exactly the hold's boxes.
 *
 * Ids are positional (delivered boxes first, then aboard, then waiting), so they change when the
 * counts do: the reducer re-keys confirmed placements onto the new ids (model/boxIdentity).
 */
export function objectiveBoxes(objective: Objective, contract: Contract, ship: Ship | null, deliveredScu: number, aboardScu: number): ObjectiveBoxes {
  const allowed = allowedBoxSizes(ship)
  const max = maxBoxFor(contract, allowed)
  const split = (scu: number): number[] => splitIntoBoxes(scu, max, allowed)
  const delivered = split(deliveredScu)
  const aboard = split(aboardScu)
  const waiting = split(objective.scuTotal - deliveredScu - aboardScu)
  const d = delivered.length
  const a = d + aboard.length
  return { sizes: [...delivered, ...aboard, ...waiting], delivered: [0, d], aboard: [d, a], waiting: [a, a + waiting.length] }
}

export const boxIdOf = (objectiveId: string, k: number): string => `${objectiveId}#${k}`

/** Splits a box id `${objectiveId}#${k}`; null when it is not in that form. */
export function parseBoxId(boxId: string): { objectiveId: string; index: number } | null {
  const m = /^(.+)#(\d+)$/.exec(boxId)
  return m ? { objectiveId: m[1]!, index: Number(m[2]) } : null
}
