import { useMemo, useState } from 'react'
import { useBca } from '../BcaProvider'
import { messageOf } from '../components/manifest/manifestModel'
import { useRecalcNotice } from '../components/manifest/useRecalcNotice'
import { HoldTimeline } from '../components/route/HoldTimeline'
import { RouteHeader } from '../components/route/RouteHeader'
import { reorderedLocationIds, stopDoneCommands } from '../components/route/routeModel'
import { StopList } from '../components/route/StopList'
import { SystemChart } from '../components/route/SystemChart'

export function RouteScreen(): React.JSX.Element {
  const { state, plan, locations, send, sendBatch } = useBca()
  const { notice, dismiss, track } = useRecalcNotice(plan)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const locationById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])

  if (!state || !plan) {
    return (
      <section className="panel placeholder" aria-label="ROUTE">
        <p className="label">WAITING FOR DATA…</p>
      </section>
    )
  }

  /** runs a user command, surfacing a rejection's text instead of swallowing it */
  const run = async (action: () => Promise<{ ok: boolean; error?: string }>, fallback: string): Promise<void> => {
    setError(null)
    setBusy(true)
    try {
      const r = await track(action)
      if (!r.ok) setError(r.error ?? fallback)
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  const setOrder = (order: string[] | null): Promise<void> =>
    run(() => send({ type: 'route.setManualOrder', origin: 'user', order }), 'The server rejected the order')

  const next = plan.nextStop
  const nextIndex = next ? Math.max(0, plan.stops.indexOf(next)) : -1

  return (
    <div className="route-screen">
      <RouteHeader
        plan={plan}
        locationById={locationById}
        manual={state.manualOrder !== null}
        busy={busy}
        onStopDone={() => next && void run(() => sendBatch(stopDoneCommands(next)), 'The server rejected the stop')}
        onAuto={() => void setOrder(null)}
        onManual={() => void setOrder(plan.stops.map((s) => s.locationId))}
      />
      {error && (
        <div className="banner red" role="alert">
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="banner notice" role="status">
          <span>{notice}</span>
          <button type="button" className="touch-target" aria-label="Dismiss notice" onClick={dismiss}>
            ✕
          </button>
        </div>
      )}
      {plan.stops.length === 0 ? (
        <section className="panel placeholder" aria-label="No active contracts">
          <p className="label">NO ACTIVE CONTRACTS</p>
        </section>
      ) : (
        <div className="route-body">
          <div className="route-chart panel">
            <SystemChart plan={plan} locations={locations} currentLocation={state.currentLocation} />
          </div>
          <div className="route-side">
            <StopList
              stops={plan.stops}
              capacity={plan.capacity}
              locationById={locationById}
              nextIndex={nextIndex}
              onReorder={(from, to) => void setOrder(reorderedLocationIds(plan, from, to))}
              onToggleElevator={(id, has) =>
                void run(() => send({ type: 'location.setElevatorOverride', origin: 'user', id, value: !has }), 'The server rejected the override')
              }
            />
            <HoldTimeline stops={plan.stops} capacity={plan.capacity} />
          </div>
        </div>
      )}
    </div>
  )
}
