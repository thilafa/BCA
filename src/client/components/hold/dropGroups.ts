import type { HoldBox } from '@core/hold/types'
import type { PlanStop } from '@core/plan/buildPlan'
import type { BoxInfo } from './stopView'

/** the letter of a box whose destination is unknown (or has no letter) */
export const UNKNOWN_LETTER = '?'

/** 0 → A … 25 → Z, 26 → AA, 27 → AB … */
export function letterAt(i: number): string {
  let s = ''
  for (let n = i; n >= 0; n = Math.floor(n / 26) - 1) s = String.fromCharCode(65 + (n % 26)) + s
  return s
}

/**
 * A letter per destination location, A, B, C… in the order the route ahead drops at them (a later
 * visit keeps its first letter). `others`, destinations on view that the route never drops at, follow
 * by name. Insertion order is letter order.
 */
export function dropLetters(stops: readonly Pick<PlanStop, 'locationId' | 'drops'>[], others: Iterable<{ id: string; name: string }> = []): Map<string, string> {
  const order: string[] = []
  for (const s of stops) if (s.drops.length > 0 && !order.includes(s.locationId)) order.push(s.locationId)
  const rest = [...others].filter((o) => !order.includes(o.id)).sort((a, b) => a.name.localeCompare(b.name))
  for (const o of rest) if (!order.includes(o.id)) order.push(o.id)
  return new Map(order.map((id, i) => [id, letterAt(i)]))
}

/** The route's letters for the hold: its drop order, then every other destination of a box in the hold, by name. */
export function holdLetters(stops: readonly Pick<PlanStop, 'locationId' | 'drops'>[], boxes: readonly Pick<HoldBox, 'destId'>[], nameOf: (id: string) => string): Map<string, string> {
  return dropLetters(stops, boxes.flatMap((b) => (b.destId === null ? [] : [{ id: b.destId, name: nameOf(b.destId) }])))
}

export const letterOf = (letters: ReadonlyMap<string, string>, destId: string | null): string =>
  destId === null ? UNKNOWN_LETTER : (letters.get(destId) ?? UNKNOWN_LETTER)

/** `4× 24 SCU · 1× 8 · 2× 4 = 110 SCU · 7 BOXES`: boxes per size, largest first, then the total. */
export function sizeSummary(sizes: readonly number[]): string {
  const count = new Map<number, number>()
  for (const s of sizes) count.set(s, (count.get(s) ?? 0) + 1)
  const parts = [...count].sort((a, b) => b[0] - a[0]).map(([size, n], i) => `${n}× ${size}${i === 0 ? ' SCU' : ''}`)
  const total = sizes.reduce((a, b) => a + b, 0)
  return `${parts.join(' · ')} = ${total} SCU · ${sizes.length} ${sizes.length === 1 ? 'BOX' : 'BOXES'}`
}

/** Boxes of a stop's list that share a drop-off (LOAD HERE) or a contract (UNLOAD HERE). */
export interface CheckGroup<T extends BoxInfo = BoxInfo> {
  key: string
  /** the destination's letter */
  letter: string
  destId: string | null
  /** destination name; null when unknown */
  destination: string | null
  /** contract title for a contract group, else null */
  contract: string | null
  rows: T[]
  scu: number
  summary: string
}

function groupBy<T extends BoxInfo>(rows: readonly T[], keyOf: (r: T) => string, letters: ReadonlyMap<string, string>, byContract: boolean): CheckGroup<T>[] {
  const groups = new Map<string, T[]>()
  for (const r of rows) {
    const key = keyOf(r)
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  return [...groups].map(([key, members]) => {
    const first = members[0]!
    return {
      key,
      letter: letterOf(letters, first.destId),
      destId: first.destId,
      destination: first.destination,
      contract: byContract ? first.contract : null,
      rows: members,
      scu: members.reduce((n, r) => n + r.size, 0),
      summary: sizeSummary(members.map((r) => r.size))
    }
  })
}

/** LOAD HERE: one group per destination, in letter (drop) order, unknown destinations last; boxes keep their list order. */
export function groupByDestination<T extends BoxInfo>(rows: readonly T[], letters: ReadonlyMap<string, string>): CheckGroup<T>[] {
  const rank = new Map([...letters.keys()].map((id, i) => [id, i]))
  const at = (g: CheckGroup<T>): number => (g.destId === null ? rank.size + 1 : (rank.get(g.destId) ?? rank.size))
  return groupBy(rows, (r) => r.destId ?? '', letters, false).sort((a, b) => at(a) - at(b))
}

/** UNLOAD HERE (every box goes to this stop): one group per contract, in the order their first box is pulled. */
export function groupByContract<T extends BoxInfo>(rows: readonly T[], letters: ReadonlyMap<string, string>): CheckGroup<T>[] {
  return groupBy(rows, (r) => r.contractId || r.objectiveId, letters, true)
}

/** how much of a group is ticked */
export function groupCheck(ids: readonly string[], checked: ReadonlySet<string>): 'all' | 'some' | 'none' {
  const n = ids.filter((id) => checked.has(id)).length
  return n === 0 ? 'none' : n === ids.length ? 'all' : 'some'
}

/** A group's check: a fully ticked group is unticked, any other is ticked whole; boxes outside it stay. */
export function toggleGroup(checked: readonly string[], ids: readonly string[]): string[] {
  const on = new Set(checked)
  if (ids.every((id) => on.has(id))) return checked.filter((id) => !ids.includes(id))
  return [...checked, ...ids.filter((id) => !on.has(id))]
}
