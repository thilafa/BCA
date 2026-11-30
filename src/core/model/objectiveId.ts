/**
 * The id an objective added to a contract gets: the first `<contractId>:<n>` no objective has, counting up from the
 * number it has. Contracts saved by earlier versions can have gaps (`:0` and `:2`), so the count alone may be taken.
 * The store (objective.added) and Quick Fix's prediction of its ids (several rows in one batch) both use it.
 */
export function nextObjectiveId(contractId: string, taken: readonly string[]): string {
  let n = taken.length
  while (taken.includes(`${contractId}:${n}`)) n++
  return `${contractId}:${n}`
}
