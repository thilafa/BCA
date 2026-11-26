import type { CargoLine, PlanStop, PlanView } from './buildPlan'

export interface PlanDiff {
  stopCountDelta: number
  travelGmDelta: number
  /** same locations, different visiting sequence (added or removed stops show in changedLocations) */
  reordered: boolean
  changedLocations: string[]
}

const sameMultiset = (a: string[], b: string[]): boolean => {
  const x = [...a].sort()
  const y = [...b].sort()
  return x.length === y.length && x.every((v, i) => v === y[i])
}

/** what happens at each location, summed over repeat visits, as a comparable string */
function contents(stops: PlanStop[]): Map<string, string> {
  const events = new Map<string, string[]>()
  const note = (id: string, kind: string, lines: CargoLine[]): void => {
    const list = events.get(id) ?? []
    for (const l of lines) list.push(`${kind}:${l.objectiveId}:${l.scu}`)
    events.set(id, list)
  }
  for (const s of stops) {
    note(s.locationId, 'pick', s.picks)
    note(s.locationId, 'drop', s.drops)
  }
  return new Map([...events].map(([id, list]) => [id, list.sort().join('|')]))
}

export function diffPlans(before: PlanView, after: PlanView): PlanDiff {
  const a = before.stops.map((s) => s.locationId)
  const b = after.stops.map((s) => s.locationId)
  const was = contents(before.stops)
  const now = contents(after.stops)
  const changed = [...new Set([...was.keys(), ...now.keys()])].filter((id) => was.get(id) !== now.get(id))
  return {
    stopCountDelta: b.length - a.length,
    travelGmDelta: after.travelGm - before.travelGm,
    reordered: sameMultiset(a, b) && a.some((id, i) => id !== b[i]),
    changedLocations: changed.sort()
  }
}
