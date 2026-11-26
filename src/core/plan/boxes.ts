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

/**
 * Box sizes (SCU) of an objective's whole total, by box index k: box ids are `${objectiveId}#${k}`.
 * Indexed over the full total so delivering part of it never renumbers the boxes still to carry;
 * boxSegments says which indices are delivered, aboard and waiting.
 */
export function boxesOf(objective: Objective, contract: Contract, ship: Ship | null): number[] {
  const allowed = allowedBoxSizes(ship)
  return splitIntoBoxes(objective.scuTotal, maxBoxFor(contract, allowed), allowed)
}

/** Box index ranges [from, to) of an objective's boxes. */
export interface BoxSegments {
  delivered: [number, number]
  aboard: [number, number]
  waiting: [number, number]
  /** delivered or aboard SCU ends inside a box: that box counts as aboard */
  offBoundary: boolean
}

/**
 * The one rule mapping SCU counts onto box indices (shared by the reducer and the hold view).
 * Boxes lie end to end over the total in index order; the first `deliveredScu` are delivered and
 * the next `aboardScu` aboard. A box is delivered once wholly covered by the delivered SCU; any
 * other box touching the aboard SCU is aboard (so a partly covered box rounds up to aboard and
 * offBoundary is set); the rest wait.
 */
export function boxSegments(sizes: readonly number[], deliveredScu: number, aboardScu: number): BoxSegments {
  const n = sizes.length
  const starts: number[] = []
  let at = 0
  for (const size of sizes) {
    starts.push(at)
    at += size
  }
  const end = (k: number): number => (k + 1 < n ? starts[k + 1]! : at)
  let d = 0
  while (d < n && end(d) <= deliveredScu) d++
  let a = d
  const aboardEnd = deliveredScu + aboardScu
  if (aboardScu > 0) while (a < n && starts[a]! < aboardEnd) a++
  const onBoundary = (scu: number): boolean => scu >= at || scu <= 0 || starts.includes(scu)
  const offBoundary = !onBoundary(deliveredScu) || (aboardScu > 0 && !onBoundary(aboardEnd))
  return { delivered: [0, d], aboard: [d, a], waiting: [a, n], offBoundary }
}
