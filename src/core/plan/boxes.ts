// Adapted from SuperCargo (MIT) — src/shared/box.ts (calculateBoxes)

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
