import { useCallback, useEffect, useRef, useState } from 'react'
import type { PlanView } from '@core/plan/buildPlan'
import { diffPlans } from '@core/plan/diff'

const AUTO_HIDE_MS = 8000
/** how long after an accepted command a plan change still counts as its result */
const SETTLE_MS = 3000

const sequence = (p: PlanView): string[] => p.stops.map((s) => s.locationId)

/** "ROUTE RECALCULATED · n STOPS REORDERED · -x Gm", or null when the stop sequence did not change. */
export function describeRecalc(before: PlanView, after: PlanView): string | null {
  const a = sequence(before)
  const b = sequence(after)
  if (a.length === b.length && a.every((id, i) => id === b[i])) return null
  const d = diffPlans(before, after)
  // diffPlans compares what happens at each location, so a pure reorder reports no changed locations;
  // count the stops whose position moved instead so the notice never says "0 STOPS REORDERED".
  const moved = d.changedLocations.length || b.filter((id, i) => id !== a[i]).length
  const sign = d.travelGmDelta < 0 ? '-' : '+'
  return `ROUTE RECALCULATED · ${moved} STOPS REORDERED · ${sign}${Math.abs(d.travelGmDelta).toFixed(1)} Gm`
}

/**
 * Shows a dismissible notice when a plan change follows a user command. Wrap user commands in
 * `track` so plan updates caused by log events never raise it.
 */
export function useRecalcNotice(plan: PlanView | null): {
  notice: string | null
  dismiss: () => void
  track: <T extends { ok: boolean }>(run: () => Promise<T>) => Promise<T>
} {
  const [notice, setNotice] = useState<string | null>(null)
  const planRef = useRef(plan)
  const base = useRef<PlanView | null>(null)
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    planRef.current = plan
    const before = base.current
    if (!before || !plan || plan === before) return
    base.current = null
    const text = describeRecalc(before, plan)
    if (text) setNotice(text)
  }, [plan])

  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), AUTO_HIDE_MS)
    return () => clearTimeout(t)
  }, [notice])

  useEffect(
    () => () => {
      if (settle.current) clearTimeout(settle.current)
    },
    []
  )

  const track = useCallback(async <T extends { ok: boolean }>(run: () => Promise<T>): Promise<T> => {
    if (settle.current) clearTimeout(settle.current)
    base.current = planRef.current
    try {
      const result = await run()
      if (result.ok) settle.current = setTimeout(() => (base.current = null), SETTLE_MS)
      else base.current = null
      return result
    } catch (e) {
      base.current = null
      throw e
    }
  }, [])

  return { notice, dismiss: useCallback(() => setNotice(null), []), track }
}
