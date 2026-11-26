import { useEffect, useMemo, useState } from 'react'
import type { BoxPlacement } from '@core/hold/types'
import type { AckResult } from '../connection'
import { useBca } from '../BcaProvider'
import { AdjustAboard } from '../components/hold/AdjustAboard'
import type { HoldCameraView } from '../components/hold/holdGeometry'
import { HoldIssues } from '../components/hold/HoldIssues'
import { HoldLegend } from '../components/hold/HoldLegend'
import { allChecked, stopCompleteCommands, type StopChecks } from '../components/hold/holdModel'
import { LazyHoldCanvas } from '../components/hold/LazyHoldCanvas'
import { PartialTurnIn } from '../components/hold/PartialTurnIn'
import { StopChecklist, type ChecklistRow } from '../components/hold/StopChecklist'
import { StopHeader } from '../components/hold/StopHeader'
import { arrivalOf, boxInfo, holdIssues, holdLegend, type BoxInfo } from '../components/hold/stopView'
import { activeContracts, destinationColor, messageOf } from '../components/manifest/manifestModel'

const VIEWS: { id: HoldCameraView; label: string }[] = [
  { id: 'iso', label: 'ISO' },
  { id: 'top', label: 'TOP' },
  { id: 'side', label: 'SIDE' }
]

/** the hold on arrival (this stop's unloads) or after it (this stop's loads in their planned spots) */
type Phase = 'before' | 'after'

const NO_CHECKS: StopChecks = { unload: [], load: [] }
const toggled = (ids: string[], id: string): string[] => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id])
const without = (ids: string[], drop: string[]): string[] => ids.filter((id) => !drop.includes(id))
const kept = (ids: string[], listed: string[]): string[] => ids.filter((id) => listed.includes(id))

/**
 * The stop view kept open while unloading: the selected stop's hold in 3D, what to pull and load
 * there, and STOP COMPLETE, which sends what was ticked as one batch.
 */
export function HoldScreen(): React.JSX.Element {
  const { state, plan, locations, send, sendBatch, openContractDetail } = useBca()
  const locationById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])
  // stops after the next one; > 0 is a read-only preview
  const [offset, setOffset] = useState(0)
  const [view, setView] = useState<HoldCameraView>('iso')
  const [phase, setPhase] = useState<Phase>('before')
  const [selected, setSelected] = useState<string | null>(null)
  // rows the owner unticked, by box id: a plan change (a contract accepted mid-stop) keeps them while
  // their boxes are still listed, and new rows start ticked
  const [unticked, setUnticked] = useState<StopChecks>(NO_CHECKS)
  const [drawer, setDrawer] = useState<'partial' | 'aboard' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // unticks belong to the next stop: forget those whose box it no longer lists (ids are positional
  // and change once cargo moves, so a stale id could name another box)
  const next = plan?.hold.steps[0]
  const nextKey = next ? `${next.unload.map((u) => u.boxId).join(',')}|${next.load.join(',')}` : ''
  useEffect(() => {
    const listed = next ? allChecked(next) : NO_CHECKS
    setUnticked((u) => {
      const pruned = { unload: kept(u.unload, listed.unload), load: kept(u.load, listed.load) }
      return pruned.unload.length === u.unload.length && pruned.load.length === u.load.length ? u : pruned
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nextKey stands for the next stop's rows
  }, [nextKey])

  if (!state || !plan) {
    return (
      <section className="panel placeholder" aria-label="HOLD">
        <p className="label">WAITING FOR DATA…</p>
      </section>
    )
  }

  /** runs a user command, surfacing a rejection's text instead of swallowing it */
  const run = async (action: () => Promise<AckResult>, fallback: string): Promise<void> => {
    setError(null)
    setBusy(true)
    try {
      const r = await action()
      if (!r.ok) setError(r.error ?? fallback)
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  const stops = plan.stops
  // the plan lists only stops still ahead: the first one is the next stop
  const nextIndex = 0
  const index = Math.min(nextIndex + offset, stops.length - 1)
  const stop = stops[index]
  const step = plan.hold.steps[index]
  const preview = index !== nextIndex

  const listed = step ? allChecked(step) : NO_CHECKS
  const checks: StopChecks = { unload: without(listed.unload, unticked.unload), load: without(listed.load, unticked.load) }
  const setChecks = (next: StopChecks): void =>
    setUnticked({ unload: without(listed.unload, next.unload), load: without(listed.load, next.load) })

  const info = (id: string): BoxInfo => boxInfo(id, plan.hold, state, locationById)
  const unloadRows: ChecklistRow[] = (step?.unload ?? []).map((u) => ({ ...info(u.boxId), badge: u.order }))
  const loadRows: ChecklistRow[] = (step?.load ?? []).map((id, i) => ({ ...info(id), badge: i + 1 }))

  const select = (boxId: string): void => {
    setSelected(boxId)
    setPhase(step?.load.includes(boxId) ? 'after' : 'before')
  }

  // 3D data mapping (routeHold): a box keeps one spot for its whole time aboard. BEFORE shows the
  // hold on arrival (hold.initial for the next stop, else the hold the previous stop leaves:
  // everything aboard on arrival, including the boxes delivered here) with this stop's unloads
  // badged in pull order; AFTER LOADING shows step.placements (what stays aboard plus this stop's
  // loads at their planned spots) with the loads badged by their LOAD HERE row number.
  const arrival = step ? arrivalOf(plan.hold, index) : null
  const placements: BoxPlacement[] = step ? (phase === 'before' ? arrival!.placements : step.placements) : []
  const highlight: Record<string, number> = Object.fromEntries(phase === 'before' ? unloadRows.map((r) => [r.id, r.badge]) : loadRows.map((r) => [r.id, r.badge]))

  const complete = (): void => {
    if (!stop || !step) {
      setError('NO HOLD PLAN FOR THIS STOP')
      return
    }
    setSelected(null)
    void run(async () => {
      const r = await sendBatch(stopCompleteCommands(step, stop, checks, stop.locationId, { state, hold: plan.hold }))
      // the next stop starts with every row ticked
      if (r.ok) setUnticked(NO_CHECKS)
      return r
    }, 'The server rejected the stop')
  }
  const moveBox = (placement: BoxPlacement): void => void run(() => send({ type: 'box.move', origin: 'user', placement }), 'The server rejected the move')
  const setAboard = (objectiveId: string, scu: number): void =>
    void run(() => send({ type: 'cargo.setAboard', origin: 'user', objectiveId, scu }), 'The server rejected the correction')

  const emptyText = activeContracts(state).length > 0 ? 'NO ROUTABLE STOPS' : 'NO ACTIVE CONTRACTS'

  return (
    <div className="hold-screen">
      {stop && (
        <StopHeader
          stops={stops}
          index={index}
          nextIndex={nextIndex}
          locationById={locationById}
          onSelect={(i) => {
            setOffset(i - nextIndex)
            setError(null)
            setSelected(null)
            setPhase('before')
          }}
        />
      )}
      {error && (
        <div className="banner red" role="alert">
          <span>{error}</span>
        </div>
      )}
      {plan.hold.warnings.map((w) => (
        <div key={w} className="banner amber" role="alert">
          <span>{w}</span>
        </div>
      ))}
      {!stop ? (
        <section className="panel placeholder" aria-label={emptyText}>
          <p className="label">{emptyText}</p>
        </section>
      ) : (
        <div className="hold-body">
          <div className="hold-stage panel">
            <div className="hold-toolbar">
              <div className="segmented" role="group" aria-label="Camera">
                {VIEWS.map((v) => (
                  <button key={v.id} type="button" className={`touch-target ${view === v.id ? 'on' : ''}`} aria-pressed={view === v.id} onClick={() => setView(v.id)}>
                    {v.label}
                  </button>
                ))}
              </div>
              <div className="segmented" role="group" aria-label="Hold phase">
                <button type="button" className={`touch-target ${phase === 'before' ? 'on' : ''}`} aria-pressed={phase === 'before'} onClick={() => setPhase('before')}>
                  BEFORE
                </button>
                <button type="button" className={`touch-target ${phase === 'after' ? 'on' : ''}`} aria-pressed={phase === 'after'} onClick={() => setPhase('after')}>
                  AFTER LOADING
                </button>
              </div>
            </div>
            {phase === 'after' && <p className="label">NUMBERS = LOAD HERE ROWS</p>}
            <div className="hold-viewport">
              {plan.hold.hold ? (
                <>
                  <LazyHoldCanvas
                    hold={plan.hold.hold}
                    placements={placements}
                    boxes={plan.hold.boxes}
                    highlight={highlight}
                    dimOthers
                    selected={selected}
                    view={view}
                    // only on arrival: after loading, boxes delivered here are hidden and a drop
                    // onto their spot could overlap a box still aboard before the stop
                    onMoveBox={preview || phase !== 'before' ? undefined : moveBox}
                  />
                  <HoldLegend entries={holdLegend(placements, plan.hold.boxes, locationById, stop.locationId)} />
                </>
              ) : (
                <p className="label hold-none">NO SHIP · CHECKLISTS ONLY</p>
              )}
            </div>
            {step && arrival && <HoldIssues issues={holdIssues(arrival, step)} info={info} />}
          </div>
          <div className="hold-side">
            {(['UNLOAD HERE', 'LOAD HERE'] as const).map((title) => {
              const side = title === 'UNLOAD HERE' ? 'unload' : 'load'
              return (
                <StopChecklist
                  key={title}
                  title={title}
                  rows={side === 'unload' ? unloadRows : loadRows}
                  // unloads all go to this stop: their total takes its color
                  totalColor={side === 'unload' ? `var(--dest-${destinationColor(stop.locationId)})` : undefined}
                  checked={new Set(checks[side])}
                  disabled={preview}
                  selected={selected}
                  onToggle={(id) => setChecks({ ...checks, [side]: toggled(checks[side], id) })}
                  onSelect={select}
                  onOpenContract={openContractDetail}
                />
              )
            })}
          </div>
        </div>
      )}
      <div className="bottom-bar">
        {stop && (
          <button type="button" className="touch-target" disabled={preview || !step || unloadRows.length + loadRows.length === 0} onClick={() => setDrawer('partial')}>
            PARTIAL TURN-IN
          </button>
        )}
        <button type="button" className="touch-target" onClick={() => setDrawer('aboard')}>
          ADJUST ABOARD
        </button>
        {stop && !preview && (
          <button type="button" className="primary touch-target stop-complete" disabled={busy} onClick={complete}>
            STOP COMPLETE →
          </button>
        )}
      </div>
      {drawer === 'partial' && <PartialTurnIn unload={unloadRows} load={loadRows} checks={checks} onChange={setChecks} onClose={() => setDrawer(null)} />}
      {drawer === 'aboard' && <AdjustAboard state={state} locationById={locationById} onSet={setAboard} onClose={() => setDrawer(null)} />}
    </div>
  )
}
