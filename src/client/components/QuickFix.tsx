import { useEffect, useMemo, useState } from 'react'
import type { Command, EditableField } from '@core/model/commands'
import { BOX_SIZES, type Contract } from '@core/model/types'
import { useBca } from '../BcaProvider'
import { ConflictList } from './manifest/ConflictList'
import { ImpactPreview, type PreviewState } from './manifest/ImpactPreview'
import { LocationPicker } from './manifest/LocationPicker'
import { Stepper } from './Stepper'

const SCU_PICKS = [16, 32, 48, 64]

export type Track = <T extends { ok: boolean }>(run: () => Promise<T>) => Promise<T>

export interface QuickFixProps {
  contractId: string | 'new'
  onClose: () => void
  /** wraps user commands so the screen can announce a resulting route change */
  track?: Track
}

interface ObjectiveValues {
  commodity: string
  scuTotal: number | null
  pickup: string | null
  destination: string | null
}
interface Values {
  maxBoxSize: number | null
  reward: string
  objectives: Record<string, ObjectiveValues>
}
/** Only what the user changed; everything else keeps following the live contract. */
interface Edits {
  maxBoxSize?: number
  reward?: string
  objectives: Record<string, Partial<ObjectiveValues>>
}

const passThrough: Track = (run) => run()

function valuesOf(contract: Contract | null, newObjectiveId: string): Values {
  if (!contract) {
    return { maxBoxSize: null, reward: '', objectives: { [newObjectiveId]: { commodity: '', scuTotal: null, pickup: null, destination: null } } }
  }
  return {
    maxBoxSize: contract.maxBoxSize,
    reward: contract.reward === null ? '' : String(contract.reward),
    objectives: Object.fromEntries(
      contract.objectives.map((o) => [o.id, { commodity: o.commodity, scuTotal: o.scuTotal, pickup: o.pickup, destination: o.destination }])
    )
  }
}

const rewardOf = (text: string): number | null => (text === '' ? null : Number(text))

export function QuickFix({ contractId, onClose, track = passThrough }: QuickFixProps): React.JSX.Element {
  const { state, locations, send, sendBatch, preview } = useBca()
  const isNew = contractId === 'new'
  const [newId] = useState(() => crypto.randomUUID())
  const contract = isNew ? null : (state?.contracts[contractId] ?? null)
  const objectiveIds = isNew ? [`${newId}:0`] : (contract?.objectives.map((o) => o.id) ?? [])
  const base = valuesOf(contract, `${newId}:0`)
  const [edits, setEdits] = useState<Edits>({ objectives: {} })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pv, setPv] = useState<PreviewState>({ status: 'idle' })
  const locationById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])

  const now: Values = {
    maxBoxSize: edits.maxBoxSize ?? base.maxBoxSize,
    reward: edits.reward ?? base.reward,
    objectives: Object.fromEntries(objectiveIds.map((id) => [id, { ...base.objectives[id]!, ...edits.objectives[id] }]))
  }
  const editObjective = (id: string, patch: Partial<ObjectiveValues>): void =>
    setEdits((e) => ({ ...e, objectives: { ...e.objectives, [id]: { ...e.objectives[id], ...patch } } }))

  const commands = buildCommands()
  const commandKey = JSON.stringify(commands)

  function buildCommands(): Command[] {
    if (isNew) {
      const o = now.objectives[`${newId}:0`]
      if (!o || !o.commodity.trim() || !o.scuTotal || !o.destination) return []
      const name = (id: string | null): string | null => (id ? (locationById.get(id)?.name ?? id) : null)
      const pickupName = name(o.pickup)
      const commodity = o.commodity.trim()
      const draft: Contract = {
        id: newId,
        title: `${commodity} to ${name(o.destination)}`,
        status: 'active',
        origin: 'user',
        acceptedAt: new Date().toISOString(),
        reward: rewardOf(now.reward),
        maxBoxSize: now.maxBoxSize,
        objectives: [
          {
            id: `${newId}:0`,
            commodity,
            rawCommodity: commodity,
            scuTotal: o.scuTotal,
            pickup: o.pickup,
            rawPickup: pickupName,
            destination: o.destination,
            rawDestination: name(o.destination)
          }
        ],
        rawPickup: pickupName,
        provenance: {},
        conflicts: []
      }
      return [{ type: 'contract.manual', origin: 'user', contract: draft }]
    }
    if (!contract) return []
    const edit = (objectiveId: string | null, field: EditableField, value: unknown): Command => ({
      type: 'field.edit',
      origin: 'user',
      contractId: contract.id,
      objectiveId,
      field,
      value
    })
    const out: Command[] = []
    for (const o of contract.objectives) {
      const e = edits.objectives[o.id] ?? {}
      for (const field of ['commodity', 'scuTotal', 'pickup', 'destination'] as const) {
        const value = e[field]
        if (value !== undefined && value !== null && value !== o[field] && (field !== 'commodity' || String(value).trim() !== '')) {
          out.push(edit(o.id, field, field === 'commodity' ? String(value).trim() : value))
        }
      }
    }
    if (edits.maxBoxSize !== undefined && edits.maxBoxSize !== contract.maxBoxSize) out.push(edit(null, 'maxBoxSize', edits.maxBoxSize))
    if (edits.reward !== undefined && edits.reward !== '' && Number(edits.reward) !== contract.reward) out.push(edit(null, 'reward', Number(edits.reward)))
    return out
  }

  useEffect(() => {
    if (commands.length === 0) {
      setPv({ status: 'idle' })
      return
    }
    let cancelled = false
    setPv({ status: 'loading' })
    preview(commands).then(
      (r) => !cancelled && setPv({ status: 'ok', plan: r.plan, diff: r.diff }),
      (e: unknown) => !cancelled && setPv({ status: 'error', error: e instanceof Error ? e.message : String(e) })
    )
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- commandKey is the commands' identity
  }, [commandKey])

  const run = async (cmds: Command[], batch: boolean, then?: () => void): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const result = await track(() => (batch ? sendBatch(cmds) : send(cmds[0]!)))
      if (!result.ok) setError(result.error ?? 'The server rejected the change')
      else then?.()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  if (!isNew && !contract) {
    return (
      <aside className="drawer panel" role="dialog" aria-label="Fix contract">
        <p className="amber">This contract no longer exists.</p>
        <button type="button" className="touch-target" onClick={onClose}>
          CLOSE
        </button>
      </aside>
    )
  }

  const multi = objectiveIds.length > 1
  return (
    <aside className="drawer panel" role="dialog" aria-label={isNew ? 'New contract' : `Fix contract ${contract?.title ?? ''}`}>
      <header className="drawer-head">
        <div>
          <h2>{isNew ? 'NEW CONTRACT' : 'FIX CONTRACT'}</h2>
          {contract && <p className="label mono">{contract.title}</p>}
        </div>
        <button type="button" className="touch-target" aria-label="Close" onClick={onClose}>
          ✕
        </button>
      </header>

      {contract && <ConflictList contract={contract} locations={locationById} disabled={busy} onResolve={(cmd) => void run([cmd], false)} />}

      <div className="drawer-body">
        {objectiveIds.map((id, i) => {
          const o = now.objectives[id]!
          const live = contract?.objectives.find((x) => x.id === id)
          const sfx = multi ? ` ${i + 1}` : ''
          return (
            <fieldset key={id} className="fix-objective">
              {multi && <legend className="label">OBJECTIVE {i + 1}</legend>}
              <label className="fix-row">
                <span className="label">COMMODITY</span>
                <input
                  className="field-input"
                  aria-label={`Commodity${sfx}`}
                  value={o.commodity}
                  onChange={(e) => editObjective(id, { commodity: e.target.value })}
                />
              </label>
              <div className="fix-row">
                <span className="label">DESTINATION</span>
                <LocationPicker
                  label={`Destination${sfx}`}
                  value={o.destination}
                  raw={live?.rawDestination ?? null}
                  locations={locations}
                  onChange={(v) => editObjective(id, { destination: v })}
                />
              </div>
              <div className="fix-row">
                <span className="label">PICKUP</span>
                <LocationPicker
                  label={`Pickup${sfx}`}
                  value={o.pickup}
                  raw={live?.rawPickup ?? null}
                  locations={locations}
                  onChange={(v) => editObjective(id, { pickup: v })}
                />
              </div>
              <div className="fix-row">
                <span className="label">SCU</span>
                <div>
                  <div className="scu-line">
                    <Stepper label={`SCU${sfx}`} value={o.scuTotal ?? 0} min={1} max={9999} step={1} amberWhenEdited onCommit={(v) => editObjective(id, { scuTotal: v })} />
                    {live && o.scuTotal !== live.scuTotal && <span className="was amber mono">WAS {live.scuTotal}</span>}
                  </div>
                  <div className="quick-picks">
                    {SCU_PICKS.map((n) => (
                      <button key={n} type="button" className={`touch-target mono ${o.scuTotal === n ? 'on' : ''}`} aria-label={`SCU ${n}${sfx}`.trim()} onClick={() => editObjective(id, { scuTotal: n })}>
                        {n}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </fieldset>
          )
        })}
        <div className="fix-row">
          <span className="label">MAX BOX SIZE</span>
          <div className="segmented">
            {BOX_SIZES.map((n) => (
              <button
                key={n}
                type="button"
                className={`touch-target mono ${now.maxBoxSize === n ? 'on' : ''}`}
                aria-label={`Max box size ${n}`}
                aria-pressed={now.maxBoxSize === n}
                onClick={() => setEdits((e) => ({ ...e, maxBoxSize: n }))}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
        <label className="fix-row">
          <span className="label">REWARD</span>
          <input
            className="field-input mono"
            aria-label="Reward"
            inputMode="numeric"
            placeholder="aUEC"
            value={now.reward}
            onChange={(e) => setEdits((x) => ({ ...x, reward: e.target.value.replace(/\D/g, '') }))}
          />
        </label>
        <ImpactPreview preview={pv} locations={locationById} />
        {error && (
          <p role="alert" className="amber">
            {error}
          </p>
        )}
      </div>

      <footer className="drawer-foot">
        <button type="button" className="primary touch-target" disabled={busy || commands.length === 0} onClick={() => void run(commands, true, onClose)}>
          APPLY &amp; RECALCULATE
        </button>
        <button type="button" className="touch-target" onClick={onClose}>
          DISCARD
        </button>
      </footer>
    </aside>
  )
}
