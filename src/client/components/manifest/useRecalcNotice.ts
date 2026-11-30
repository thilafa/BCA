import { useCallback, useEffect, useRef, useState } from 'react'
import type { PlanView } from '@core/plan/buildPlan'
import { diffPlans } from '@core/plan/diff'
import { CONFIRMATION_BANNER_MS, useAutoHide } from '../banners'
/** how long after an accepted command a plan change still counts as its result */
const SETTLE_MS = 3000

const sequence = (p: PlanView): string[] => p.stops.map((s) => s.locationId)

/** smallest travel change worth announcing; below it "+0.0 Gm" would be noise */
const MIN_GM_DELTA = 0.05

const stops = (n: number): string => `${n} ${n === 1 ? 'STOP' : 'STOPS'}`

/**
 * "ROUTE RECALCULATED · +2 STOPS ADDED · +4.1 Gm" / "· 1 STOP REMOVED" / "· 2 STOPS REORDERED" (same
 * stops, new sequence) / "· 1 STOP CHANGED" (same count, different stops); the Gm part only when it
 * moved by at least 0.05. Null when the stop sequence did not change.
 */
export function describeRecalc(before: PlanView, after: PlanView): string | null {
  const a = sequence(before)
  const b = sequence(after)
  if (a.length === b.length && a.every((id, i) => id === b[i])) return null
  const d = diffPlans(before, after)
  const moved = b.filter((id, i) => id !== a[i]).length
  const what =
    d.stopCountDelta > 0
      ? `+${stops(d.stopCountDelta)} ADDED`
      : d.stopCountDelta < 0
        ? `${stops(-d.stopCountDelta)} REMOVED`
        : `${stops(moved)} ${d.reordered ? 'REORDERED' : 'CHANGED'}`
  const parts = ['ROUTE RECALCULATED', what]
  if (Math.abs(d.travelGmDelta) >= MIN_GM_DELTA) parts.push(`${d.travelGmDelta < 0 ? '-' : '+'}${Math.abs(d.travelGmDelta).toFixed(1)} Gm`)
  return parts.join(' · ')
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

  // a confirmation: it goes by itself (✕ sooner)
  useAutoHide(notice !== null, CONFIRMATION_BANNER_MS, () => setNotice(null), notice)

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
