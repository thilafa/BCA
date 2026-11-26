// Adapted from SuperCargo (MIT) — src/shared/box.ts (calculateBoxes)
import type { Ship } from '../data/reference'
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

/** Box sizes the ship accepts (every known size when it lists none). */
export function allowedBoxSizes(ship: Ship | null): number[] {
  return ship && ship.containerSizes.length > 0 ? ship.containerSizes : [...BOX_SIZES]
}

/** Largest box a contract's cargo is split into: the contract limit, capped by the ship's largest. */
export function maxBoxFor(contract: Contract, allowed: readonly number[]): number {
  return Math.min(contract.maxBoxSize ?? 32, Math.max(...allowed))
}

/**
 * Box sizes (SCU) of what is left to carry of an objective (total minus delivered), by box index k:
 * box ids are `${objectiveId}#${k}`. The boxes aboard are the leading ones (see aboardBoxCount).
 */
export function boxesOf(objective: Objective, contract: Contract, ship: Ship | null, delivered: number): number[] {
  const allowed = allowedBoxSizes(ship)
  return splitIntoBoxes(objective.scuTotal - delivered, maxBoxFor(contract, allowed), allowed)
}

/**
 * How many of an objective's leading boxes (from boxesOf) are aboard: those whose cumulative SCU
 * fits in `aboardScu`, plus one more when SCU is left over (`exact` false: aboard is not on a box
 * boundary, so the partly-covered box counts as aboard).
 */
export function aboardBoxCount(sizes: readonly number[], aboardScu: number): { count: number; exact: boolean } {
  let count = 0
  let covered = 0
  while (count < sizes.length && covered + sizes[count]! <= aboardScu) covered += sizes[count++]!
  if (covered >= aboardScu || count === sizes.length) return { count, exact: true }
  return { count: count + 1, exact: false }
}
