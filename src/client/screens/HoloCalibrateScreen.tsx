import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { HOLO_SOURCE_FLEETYARDS, withFleetyardsFore } from '@core/hold/fleetyardsGrids'
import { CELL_METRES, HOLO_SOURCE_ESTIMATE, type HoloEntry } from '@core/hold/holoCalibration'
import { useBca } from '../BcaProvider'
import type { HoldCameraView } from '../components/hold/holdGeometry'
import { holoFor, resetHoloEntry, saveHoloEntry, useFleetyardsGridsState, useHoloCalibration } from '../components/hold/holoClient'
import { exportEntry, nudgeGrid, nudgeModelOffset, nudgeModelScale, rotateGrid, withAllGrids, type Axis } from '../components/hold/holoEdit'
import { LazyHoldCanvas } from '../components/hold/LazyHoldCanvas'
import { messageOf } from '../components/manifest/manifestModel'

export const HOLO_CALIBRATE_LOCAL_ONLY = 'HOLOGRAM CALIBRATION CAN ONLY BE CHANGED ON THIS PC'

const VIEWS: { id: HoldCameraView; label: string }[] = [
  { id: 'iso', label: 'ISO' },
  { id: 'top', label: 'TOP' },
  { id: 'side', label: 'SIDE' }
]
const AXES: Axis[] = ['x', 'y', 'z']
/** a grid moves by a whole cell or a quarter metre */
const GRID_STEPS: { label: string; metres: number }[] = [
  { label: '−1 CELL', metres: -CELL_METRES },
  { label: '−0.25 M', metres: -0.25 },
  { label: '+0.25 M', metres: 0.25 },
  { label: '+1 CELL', metres: CELL_METRES }
]
const MODEL_STEP = 0.25
const SCALE_STEP = 0.01


const fmt = (v: number): string => v.toFixed(2)

/**
 * CALIBRATE HOLOGRAM (this PC only, from Settings → SHIP): the selected ship's hologram with its main grids; a grid
 * is picked and nudged into the hull, the model moved or scaled, then SAVE keeps it as this PC's override, EXPORT
 * copies the entry for the repo's data/reference/holo-calibration.json and RESET goes back to the shipped entry.
 */
export function HoloCalibrateScreen({ onBack }: { onBack: () => void }): React.JSX.Element {
  const { local, plan } = useBca()
  const shipHold = plan?.hold.hold ?? null
  const shipName = shipHold?.ship ?? null
  const { calibration, reload } = useHoloCalibration(local)
  const hasModel = local && holoFor(calibration, shipName) !== null
  // FleetYards' answer decides what is in force: the tool waits for it (or its failure) before it starts, so a late
  // answer never replaces the estimate or the edits made on it
  const { view: fleetyards, settled } = useFleetyardsGridsState(shipName, hasModel)
  const waiting = hasModel && !settled
  // the entry in force (FleetYards' placement when it wins), or the seed of an estimate: the canvas makes the
  // estimate (or FleetYards' missing grids) once the model loads (onEstimate)
  const shipped = useMemo(() => (settled ? holoFor(calibration, shipName, fleetyards) : null), [calibration, shipName, fleetyards, settled])
  const [draft, setDraft] = useState<HoloEntry | null>(null)
  // the ship whose draft has edits not saved: what is in force changing (a reload) never replaces them
  const dirty = useRef<string | null>(null)
  // counts the edits, so a SAVE clears the dirty mark only when nothing was edited while it was under way
  const edits = useRef(0)
  // RESET starts over from what is in force even when that is the same object (an estimate's seed)
  const [restarts, setRestarts] = useState(0)
  // the bow FleetYards' grids imply while their placement is the one being edited
  const hold = useMemo(() => (shipHold ? withFleetyardsFore(shipHold, fleetyards, draft) : null), [shipHold, fleetyards, draft])
  const [gridId, setGridId] = useState<string | null>(null)
  const [view, setView] = useState<HoldCameraView>('iso')
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [exported, setExported] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // a fresh calibration (opened, saved or reset) is the starting point; every main grid gets a placement to move
  const start = useCallback(
    (from: HoloEntry): void => {
      if (!hold) return
      const next = withAllGrids(from, hold)
      setDraft(next)
      setGridId((g) => (g && next.grids[g] ? g : (hold.bays.find((b) => b.autoLoad && next.grids[b.id])?.id ?? null)))
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the ship's hold, not every plan
    [shipName]
  )
  useEffect(() => {
    // an edited draft for this ship stays until SAVE or RESET
    if (dirty.current !== null && dirty.current === shipName) return
    dirty.current = null
    if (!shipped || !hold) return setDraft(null)
    // a seed stays one (the hull only) until the canvas has made the estimate
    if (shipped.seed) return setDraft(shipped)
    start(shipped)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-derived when the calibration or the ship changes, not on every plan
  }, [shipped, shipName, restarts])
  // the estimate, made once the model loaded, is where the tool starts for a ship without a calibration
  const onEstimate = useCallback((made: HoloEntry) => start(made), [start])

  const run = async (action: () => Promise<void>, done: string): Promise<void> => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await action()
      setNotice(done)
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  const edit = (next: HoloEntry): void => {
    setNotice(null)
    dirty.current = shipName
    edits.current++
    setDraft(next)
  }

  const back = (
    <button type="button" className="touch-target" onClick={onBack}>
      BACK TO SETTINGS
    </button>
  )

  if (!local) {
    return (
      <section className="panel calibrate" aria-label="CALIBRATE HOLOGRAM">
        <h2 className="label">CALIBRATE HOLOGRAM</h2>
        <p className="amber" role="status">
          {HOLO_CALIBRATE_LOCAL_ONLY}
        </p>
        <div className="calibrate-actions">{back}</div>
      </section>
    )
  }

  const grids = (hold?.bays ?? []).filter((b) => b.autoLoad && draft?.grids[b.id])
  const placement = gridId ? draft?.grids[gridId] : undefined

  return (
    <section className="panel calibrate holo-calibrate" aria-label="CALIBRATE HOLOGRAM">
      <h2 className="label">
        CALIBRATE HOLOGRAM{shipName ? ` · ${shipName.toUpperCase()}` : ''}
        {draft && ` · ${draft.source === HOLO_SOURCE_ESTIMATE ? 'ESTIMATED' : draft.source === HOLO_SOURCE_FLEETYARDS ? 'FROM FLEETYARDS' : draft.verified ? 'VERIFIED' : 'NOT VERIFIED'}`}
        {shipName && calibration?.overridden.includes(shipName) && ' · OVERRIDE ON THIS PC'}
      </h2>
      {!hold || !draft ? (
        <p className="label amber">{!hold ? 'NO SHIP SELECTED' : waiting ? 'LOADING FLEETYARDS GRIDS…' : calibration ? 'NO HOLOGRAM FOR THIS SHIP' : 'LOADING CALIBRATION…'}</p>
      ) : draft.seed ? (
        // the hull loads, then the estimate is made: nothing to move before that
        <div className="holo-calibrate-body">
          <div className="holo-calibrate-stage">
            <p className="label">ESTIMATING FROM THE MODEL…</p>
            <div className="hold-viewport">
              <LazyHoldCanvas hold={hold} placements={[]} boxes={[]} highlight={{}} dimOthers={false} view={view} hologram={draft} onHologramEntry={onEstimate} />
            </div>
          </div>
        </div>
      ) : (
        <div className="holo-calibrate-body">
          <div className="holo-calibrate-stage">
            <div className="segmented" role="group" aria-label="Camera">
              {VIEWS.map((v) => (
                <button key={v.id} type="button" className={`touch-target ${view === v.id ? 'on' : ''}`} aria-pressed={view === v.id} onClick={() => setView(v.id)}>
                  {v.label}
                </button>
              ))}
            </div>
            <div className="hold-viewport">
              <LazyHoldCanvas hold={hold} placements={[]} boxes={[]} highlight={{}} dimOthers={false} view={view} hologram={draft} selectedBay={gridId} />
            </div>
          </div>
          <div className="holo-calibrate-controls">
            {grids.length > 0 && (
              <>
                <p className="label">GRID</p>
                <div className="segmented" role="group" aria-label="Grid">
                  {grids.map((b) => (
                    <button key={b.id} type="button" className={`touch-target ${gridId === b.id ? 'on' : ''}`} aria-pressed={gridId === b.id} onClick={() => setGridId(b.id)}>
                      {b.name}
                    </button>
                  ))}
                </div>
                {gridId &&
                  AXES.map((axis) => (
                    <div key={axis} className="holo-nudge" role="group" aria-label={`Grid ${axis.toUpperCase()}`}>
                      <span className="label mono">{axis.toUpperCase()}</span>
                      {GRID_STEPS.map((s) => (
                        <button
                          key={s.label}
                          type="button"
                          className="touch-target"
                          aria-label={`${axis.toUpperCase()} ${s.label}`}
                          onClick={() => edit(nudgeGrid(draft, gridId, axis, s.metres))}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  ))}
                {gridId && (
                  <button type="button" className="touch-target" onClick={() => edit(rotateGrid(draft, gridId))}>
                    ROTATE 90°
                  </button>
                )}
                {placement && (
                  <p className="label mono" data-testid="grid-readout">
                    X {fmt(placement.x)} · Y {fmt(placement.y)} · Z {fmt(placement.z)} M · {placement.rotY}°
                  </p>
                )}
              </>
            )}
            <p className="label">MODEL</p>
            <div className="holo-nudge" role="group" aria-label="Model scale">
              <span className="label mono">SCALE</span>
              <button type="button" className="touch-target" aria-label="MODEL SCALE −" onClick={() => edit(nudgeModelScale(draft, -SCALE_STEP))}>
                −
              </button>
              <span className="mono">{draft.model.scale.toFixed(2)}</span>
              <button type="button" className="touch-target" aria-label="MODEL SCALE +" onClick={() => edit(nudgeModelScale(draft, SCALE_STEP))}>
                +
              </button>
            </div>
            {AXES.map((axis, i) => (
              <div key={axis} className="holo-nudge" role="group" aria-label={`Model ${axis.toUpperCase()}`}>
                <span className="label mono">{axis.toUpperCase()}</span>
                {[-MODEL_STEP, MODEL_STEP].map((m) => {
                  const label = `${m < 0 ? '−' : '+'}${MODEL_STEP} M`
                  return (
                    <button
                      key={m}
                      type="button"
                      className="touch-target"
                      aria-label={`MODEL ${axis.toUpperCase()} ${label}`}
                      onClick={() => edit(nudgeModelOffset(draft, axis, m))}
                    >
                      {label}
                    </button>
                  )
                })}
                <span className="mono">{fmt(draft.model.offset[i]!)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="amber">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="label">
          {notice}
        </p>
      )}
      {exported !== null && <textarea className="field-input mono holo-export" aria-label="Exported calibration" readOnly value={exported} />}
      <div className="calibrate-actions">
        {draft && !draft.seed && shipName && (
          <>
            <button type="button" className="touch-target primary" disabled={busy} onClick={() => void run(async () => {
              const at = edits.current
              await saveHoloEntry(shipName, draft)
              // the saved entry comes back as the override; edits made meanwhile stay unsaved
              if (edits.current === at) dirty.current = null
              reload()
            }, 'SAVED ON THIS PC')}>
              SAVE
            </button>
            <button
              type="button"
              className="touch-target"
              disabled={busy}
              onClick={() => {
                // exported for the repo, it becomes a hand calibration
                const { gameVersion: _gameVersion, ...exported } = draft
                const json = exportEntry(shipName, { ...exported, source: 'hand' })
                setExported(json)
                // the text stays on screen to copy by hand when the clipboard is refused
                void run(async () => {
                  await navigator.clipboard.writeText(json)
                }, 'COPIED')
              }}
            >
              EXPORT
            </button>
            <button type="button" className="touch-target" disabled={busy} onClick={() => void run(async () => {
              await resetHoloEntry(shipName)
              setExported(null)
              dirty.current = null
              setRestarts((n) => n + 1)
              reload()
            }, 'RESET TO THE SHIPPED CALIBRATION')}>
              RESET
            </button>
          </>
        )}
        {back}
      </div>
    </section>
  )
}
