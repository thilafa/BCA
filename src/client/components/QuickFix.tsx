import { useEffect, useMemo, useState } from 'react'
import type { Command } from '@core/model/commands'
import { BOX_SIZES } from '@core/model/types'
import type { ReadResult } from '@core/reader/types'
import { useBca } from '../BcaProvider'
import { ConflictList } from './manifest/ConflictList'
import { ImpactPreview, type PreviewState } from './manifest/ImpactPreview'
import { LocationPicker } from './manifest/LocationPicker'
import { applyFixEdits, buildFixCommands, draftObjectiveId, fixProblems, fixValuesOf, messageOf, type FixEdits, type FixObjective } from './manifest/manifestModel'
import { draftFromRead, newObjectiveIds, pairObjectives, type ReadDraft } from './readModel'
import { Stepper } from './Stepper'

const SCU_PICKS = [16, 32, 48, 64]
/** a user end is an ordinary undoable command */
const END_ACTIONS = [
  ['COMPLETE', 'completed'],
  ['ABANDON', 'abandoned']
] as const

export type Track = <T extends { ok: boolean }>(run: () => Promise<T>) => Promise<T>

export interface QuickFixProps {
  contractId: string | 'new'
  onClose: () => void
  /** wraps user commands so the screen can announce a resulting route change */
  track?: Track
  /**
   * A screen read to review: its values prefill the edits (uncertain ones in amber) and nothing is sent until APPLY.
   * `contractId` is the read's matched contract, or 'new'.
   */
  read?: ReadResult
}

const passThrough: Track = (run) => run()

export function QuickFix({ contractId, onClose, track = passThrough, read }: QuickFixProps): React.JSX.Element {
  const { state, locations, send, sendBatch, preview } = useBca()
  const isNew = contractId === 'new'
  const [newId] = useState(() => crypto.randomUUID())
  const [acceptedAt] = useState(() => new Date().toISOString())
  const contract = isNew ? null : (state?.contracts[contractId] ?? null)
  const base = fixValuesOf(contract, draftObjectiveId(newId))
  // a contract the log gave no objectives drafts its first one; a read of a new contract drafts one per objective read
  const objectiveIds = contract ? Object.keys(base.objectives) : isNew ? newObjectiveIds(newId, read?.fields.objectives.length ?? 0) : []
  if (isNew) for (const id of objectiveIds) base.objectives[id] ??= { ...base.objectives[draftObjectiveId(newId)]! }
  const [draft] = useState<ReadDraft | null>(() => {
    if (!read) return null
    // a contract the log gave no objectives drafts one, which the read's first objective fills
    const targets = !contract ? objectiveIds : contract.objectives.length === 0 ? [objectiveIds[0]!] : pairObjectives(read, contract)
    return draftFromRead(read, targets)
  })
  const [edits, setEdits] = useState<FixEdits>(draft?.edits ?? { objectives: {} })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pv, setPv] = useState<PreviewState>({ status: 'idle' })
  const locationById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])

  const now = applyFixEdits(base, edits, objectiveIds)
  const [prefilled] = useState(() => applyFixEdits(base, draft?.edits ?? { objectives: {} }, objectiveIds))
  /** the reader was unsure of this value and the owner has not changed it since */
  const unsure = (key: string): boolean => {
    if (!draft?.uncertain.has(key)) return false
    if (key === 'reward') return now.reward === prefilled.reward
    if (key === 'maxBoxSize') return now.maxBoxSize === prefilled.maxBoxSize
    const cut = key.lastIndexOf('.')
    const id = key.slice(0, cut)
    const field = key.slice(cut + 1) as keyof FixObjective
    return now.objectives[id]?.[field] === prefilled.objectives[id]?.[field]
  }
  const editObjective = (id: string, patch: Partial<FixObjective>): void =>
    setEdits((e) => ({ ...e, objectives: { ...e.objectives, [id]: { ...e.objectives[id], ...patch } } }))

  const commands = buildFixCommands({ contract, newId, acceptedAt, now, edits, locations: locationById, title: draft?.title ?? null })
  const commandKey = JSON.stringify(commands)
  const problems = fixProblems(contract, edits)
  const invalid = Object.keys(problems.commodity).length > 0 || problems.reward !== null

  useEffect(() => {
    if (commands.length === 0) {
      setPv({ status: 'idle' })
      return
    }
    let cancelled = false
    setPv({ status: 'loading' })
    preview(commands).then(
      (r) => !cancelled && setPv({ status: 'ok', plan: r.plan, diff: r.diff }),
      (e: unknown) => !cancelled && setPv({ status: 'error', error: messageOf(e) })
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
      setError(messageOf(e))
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

      {read && <p className="label amber">FROM SCREEN READ · AMBER = CHECK BEFORE APPLY</p>}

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
                  className={`field-input ${problems.commodity[id] || unsure(`${id}.commodity`) ? 'amber' : ''}`}
                  aria-label={`Commodity${sfx}`}
                  aria-invalid={problems.commodity[id] ? true : undefined}
                  value={o.commodity}
                  onChange={(e) => editObjective(id, { commodity: e.target.value })}
                />
                {problems.commodity[id] && <span className="amber">{problems.commodity[id]}</span>}
              </label>
              <div className="fix-row">
                <span className="label">DESTINATION</span>
                <LocationPicker
                  label={`Destination${sfx}`}
                  value={o.destination}
                  raw={draft?.raw[id]?.destination ?? live?.rawDestination ?? null}
                  uncertain={unsure(`${id}.destination`)}
                  locations={locations}
                  onChange={(v) => editObjective(id, { destination: v })}
                />
              </div>
              <div className="fix-row">
                <span className="label">PICKUP</span>
                <LocationPicker
                  label={`Pickup${sfx}`}
                  value={o.pickup}
                  raw={draft?.raw[id]?.pickup ?? live?.rawPickup ?? null}
                  uncertain={unsure(`${id}.pickup`)}
                  locations={locations}
                  onChange={(v) => editObjective(id, { pickup: v })}
                />
              </div>
              <div className="fix-row">
                <span className="label">SCU</span>
                <div>
                  <div className={`scu-line ${unsure(`${id}.scuTotal`) ? 'unsure' : ''}`}>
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
          <div className={`segmented ${unsure('maxBoxSize') ? 'unsure' : ''}`}>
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
            className={`field-input mono ${problems.reward || unsure('reward') ? 'amber' : ''}`}
            aria-invalid={problems.reward ? true : undefined}
            aria-label="Reward"
            inputMode="numeric"
            placeholder="aUEC"
            value={now.reward}
            onChange={(e) => setEdits((x) => ({ ...x, reward: e.target.value.replace(/\D/g, '') }))}
          />
          {problems.reward && <span className="amber">{problems.reward}</span>}
        </label>
        {contract && (
          <div className="fix-row" role="group" aria-label="END CONTRACT">
            <span className="label">END CONTRACT</span>
            <div className="segmented">
              {END_ACTIONS.map(([label, status]) => (
                <button
                  key={status}
                  type="button"
                  className="touch-target"
                  disabled={busy}
                  onClick={() => void run([{ type: 'contract.ended', origin: 'user', id: contract.id, status }], false, onClose)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        <ImpactPreview preview={pv} locations={locationById} />
        {error && (
          <p role="alert" className="amber">
            {error}
          </p>
        )}
      </div>

      <footer className="drawer-foot">
        <button type="button" className="primary touch-target" disabled={busy || invalid || commands.length === 0} onClick={() => void run(commands, true, onClose)}>
          APPLY &amp; RECALCULATE
        </button>
        <button type="button" className="touch-target" onClick={onClose}>
          DISCARD
        </button>
      </footer>
    </aside>
  )
}
