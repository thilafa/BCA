import { useEffect, useMemo, useState } from 'react'
import type { Command } from '@core/model/commands'
import { soleLeg } from '@core/model/legs'
import { BOX_SIZES, type Objective } from '@core/model/types'
import { PLACEHOLDER_ASSUMED_NOTE } from '@core/reader/normalize'
import type { ReadResult } from '@core/reader/types'
import { useBca } from '../BcaProvider'
import { ConflictList } from './manifest/ConflictList'
import { ImpactPreview, type PreviewState } from './manifest/ImpactPreview'
import { LocationPicker } from './manifest/LocationPicker'
import { applyFixEdits, buildFixCommands, fixProblems, messageOf, type FixEdits, type FixObjective } from './manifest/manifestModel'
import { PickupProposals } from './PickupProposals'
import { initialSkips, planLegs, skipKey, skippedOf } from './readLegs'
import { draftFromRead, fixFrame, readTargets, type ReadDraft } from './readModel'
import { auecText } from './manifest/runsModel'
import { selectOnFocusProps } from './selectOnFocus'
import { Stepper } from './Stepper'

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
   * A screen read to review: its values prefill the edits (uncertain ones, and ones that disagree with the contract,
   * in amber) and nothing is sent until APPLY, which names the read so it is applied once.
   * `contractId` is the read's matched contract, or 'new'.
   */
  read?: ReadResult
  /** the id a new contract gets (a read's new contract has one per read); default: a random one */
  newContractId?: string
  /** a matched read's way out: review it as a new contract instead */
  onAddAsNew?: () => void
  /** asked right before APPLY sends anything; false stops it (e.g. the read's match changed meanwhile) */
  beforeApply?: () => boolean
  /** shown at the top of the drawer, e.g. why it was switched to another contract */
  notice?: string | null
  /**
   * the reviewed contract has ended (abandoned or failed) and APPLY makes it active again first (contract.restore in
   * the same batch): a read never duplicates a contract with its title (owner rule, CF-R2)
   */
  restore?: boolean
}

const passThrough: Track = (run) => run()

/** a WAS reward reads as every aUEC amount does: 210,000 */
const auecWas = (value: string | null): string => (value !== null && /^\d+$/.test(value) ? auecText(Number(value)) : (value ?? ''))

export function QuickFix({ contractId, onClose, track = passThrough, read, newContractId, onAddAsNew, beforeApply, notice = null, restore = false }: QuickFixProps): React.JSX.Element {
  const { state, locations, send, sendBatch, preview, openContractDetail } = useBca()
  const isNew = contractId === 'new'
  const [newId] = useState(() => newContractId ?? crypto.randomUUID())
  const [acceptedAt] = useState(() => new Date().toISOString())
  const contract = isNew ? null : (state?.contracts[contractId] ?? null)
  // a contract the log gave no objectives drafts its first one; a read of a new contract drafts one per objective read
  const { base, objectiveIds } = fixFrame(contract, isNew, newId, read?.fields.objectives.length ?? 0)
  const [draft] = useState<ReadDraft | null>(() => (read ? draftFromRead(read, readTargets(read, contract, objectiveIds)) : null))
  const [edits, setEdits] = useState<FixEdits>(draft?.edits ?? { objectives: {} })
  /** proposed pickups the owner leaves out (the reader's unsure ones start out left out) */
  const [skipped, setSkipped] = useState<Set<string>>(() => initialSkips(draft?.legs ?? {}))
  const toggleSkip = (key: string): void => setSkipped((s) => (s.has(key) ? new Set([...s].filter((k) => k !== key)) : new Set(s).add(key)))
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
  const nameOf = (id: string | null): string | null => (id === null ? null : (locationById.get(id)?.name ?? id))
  /**
   * The contract's current value as text, when the read prefilled this field with something else and the
   * contract has a value to disagree with (a value it does not have yet is filled in, not contradicted). The read
   * value stays amber until the owner changes it; "WAS <current>" stays while the value differs.
   */
  const was = (key: string): string | null => {
    if (!draft || !contract) return null
    const cut = key.lastIndexOf('.')
    const id = cut < 0 ? null : key.slice(0, cut)
    const field = cut < 0 ? key : key.slice(cut + 1)
    const prefilled = id === null ? field in draft.edits : field in (draft.edits.objectives[id] ?? {})
    if (!prefilled) return null
    const current = id === null ? (field === 'reward' ? base.reward || null : base.maxBoxSize) : base.objectives[id]?.[field as keyof FixObjective]
    const value = id === null ? (field === 'reward' ? now.reward : now.maxBoxSize) : now.objectives[id]?.[field as keyof FixObjective]
    if (current === null || current === undefined || value === current) return null
    return field === 'pickup' || field === 'destination' ? nameOf(current as string) : String(current)
  }
  /** the read's value disagrees with the contract and the owner has not changed it */
  const disagrees = (key: string): boolean => {
    if (was(key) === null) return false
    if (key === 'reward') return now.reward === prefilled.reward
    if (key === 'maxBoxSize') return now.maxBoxSize === prefilled.maxBoxSize
    const cut = key.lastIndexOf('.')
    const field = key.slice(cut + 1) as keyof FixObjective
    return now.objectives[key.slice(0, cut)]?.[field] === prefilled.objectives[key.slice(0, cut)]?.[field]
  }
  /** the place stands in for the game's location placeholder and the owner has not changed it */
  const assumedNote = (key: string): React.JSX.Element | null => {
    if (!draft?.assumed.has(key)) return null
    const cut = key.lastIndexOf('.')
    const field = key.slice(cut + 1) as keyof FixObjective
    if (now.objectives[key.slice(0, cut)]?.[field] !== prefilled.objectives[key.slice(0, cut)]?.[field]) return null
    return <span className="was amber mono">{PLACEHOLDER_ASSUMED_NOTE}</span>
  }
  /** amber: the reader was unsure, or its value disagrees with the contract */
  const check = (key: string): boolean => unsure(key) || disagrees(key)
  const editObjective = (id: string, patch: Partial<FixObjective>): void =>
    setEdits((e) => ({ ...e, objectives: { ...e.objectives, [id]: { ...e.objectives[id], ...patch } } }))

  const edited = buildFixCommands({
    contract,
    newId,
    acceptedAt,
    now,
    edits,
    locations: locationById,
    title: draft?.title ?? null,
    legs: draft?.legs,
    skipped,
    collected: state?.collected,
    raw: draft?.raw
  })
  const commands: Command[] = restore && contract ? [{ type: 'contract.restore', origin: 'user', id: contract.id }, ...edited] : edited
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

  const run = async (cmds: Command[], batch: boolean, then?: () => void, readId?: string): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const result = await track(() => (!batch ? send(cmds[0]!) : readId === undefined ? sendBatch(cmds) : sendBatch(cmds, readId)))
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
  /** what applying the read's pickup list does per objective (it has several pickups) */
  const legRows = (id: string, live: Objective | undefined) => {
    const proposals = draft?.legs[id]
    const target = contract && live ? { contract, objective: live, collected: state?.collected ?? {} } : null
    return proposals ? planLegs(target, now.objectives[id]?.scuTotal ?? live?.scuTotal ?? null, proposals, skippedOf(skipped, id)).rows : null
  }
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
      {notice && (
        <p role="status" className="amber">
          {notice}
        </p>
      )}
      {onAddAsNew && (
        <button type="button" className="touch-target" onClick={onAddAsNew}>
          ADD AS NEW CONTRACT
        </button>
      )}

      {contract && <ConflictList contract={contract} locations={locationById} disabled={busy} onResolve={(cmd) => void run([cmd], false)} />}

      <div className="drawer-body">
        {objectiveIds.map((id, i) => {
          const o = now.objectives[id]!
          const live = contract?.objectives.find((x) => x.id === id)
          const sfx = multi ? ` ${i + 1}` : ''
          const proposed = legRows(id, live)
          return (
            <fieldset key={id} className="fix-objective">
              {multi && <legend className="label">OBJECTIVE {i + 1}</legend>}
              <label className="fix-row">
                <span className="label">COMMODITY</span>
                <input
                  className={`field-input ${problems.commodity[id] || check(`${id}.commodity`) ? 'amber' : ''}`}
                  aria-label={`Commodity${sfx}`}
                  aria-invalid={problems.commodity[id] ? true : undefined}
                  value={o.commodity}
                  {...selectOnFocusProps}
                  onChange={(e) => editObjective(id, { commodity: e.target.value })}
                />
                {was(`${id}.commodity`) !== null && <span className="was amber mono">WAS {was(`${id}.commodity`)}</span>}
                {problems.commodity[id] && <span className="amber">{problems.commodity[id]}</span>}
              </label>
              <div className="fix-row">
                <span className="label">DESTINATION</span>
                <LocationPicker
                  label={`Destination${sfx}`}
                  value={o.destination}
                  raw={draft?.raw[id]?.destination ?? live?.rawDestination ?? null}
                  rawSource={draft?.raw[id]?.destination != null ? 'screen' : 'log'}
                  was={was(`${id}.destination`)}
                  uncertain={check(`${id}.destination`)}
                  locations={locations}
                  onChange={(v) => editObjective(id, { destination: v })}
                />
                {assumedNote(`${id}.destination`)}
              </div>
              <div className="fix-row">
                <span className="label">PICKUP</span>
                {proposed && <PickupProposals rows={proposed} locations={locationById} onToggle={(j) => toggleSkip(skipKey(id, j))} />}
                {live && live.pickups.length > 1 ? (
                  // the single pickup field cannot express several legs: they are edited in the contract panel
                  <button
                    type="button"
                    className="touch-target"
                    onClick={() => {
                      openContractDetail(contractId)
                      onClose()
                    }}
                  >
                    {live.pickups.length} PICKUPS — EDIT IN CONTRACT
                  </button>
                ) : proposed ? null : (
                  <LocationPicker
                    label={`Pickup${sfx}`}
                    value={o.pickup}
                    raw={draft?.raw[id]?.pickup ?? (live && soleLeg(live)?.rawLocation) ?? null}
                    rawSource={draft?.raw[id]?.pickup != null ? 'screen' : 'log'}
                    was={was(`${id}.pickup`)}
                    uncertain={check(`${id}.pickup`)}
                    locations={locations}
                    onChange={(v) => editObjective(id, { pickup: v })}
                  />
                )}
                {!proposed && assumedNote(`${id}.pickup`)}
              </div>
              <div className="fix-row">
                <span className="label">TOTAL SCU (CONTRACT)</span>
                <div>
                  <div className={`scu-line ${check(`${id}.scuTotal`) ? 'unsure' : ''}`}>
                    <Stepper label={`SCU${sfx}`} value={o.scuTotal ?? 0} min={1} max={9999} step={1} bigStep={10} amberWhenEdited onCommit={(v) => editObjective(id, { scuTotal: v })} />
                    {live && o.scuTotal !== live.scuTotal && <span className="was amber mono">WAS {live.scuTotal}</span>}
                  </div>
                  <p className="label">ANY AMOUNT — BOX SIZE IS MAX BOX SIZE BELOW</p>
                </div>
              </div>
            </fieldset>
          )
        })}
        <div className="fix-row">
          <span className="label">MAX BOX SIZE</span>
          <div className={`segmented ${check('maxBoxSize') ? 'unsure' : ''}`}>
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
          {was('maxBoxSize') !== null && <span className="was amber mono">WAS {was('maxBoxSize')}</span>}
        </div>
        <label className="fix-row">
          <span className="label">REWARD</span>
          <input
            className={`field-input mono ${problems.reward || check('reward') ? 'amber' : ''}`}
            aria-invalid={problems.reward ? true : undefined}
            aria-label="Reward"
            inputMode="numeric"
            placeholder="aUEC"
            value={now.reward}
            {...selectOnFocusProps}
            onChange={(e) => setEdits((x) => ({ ...x, reward: e.target.value.replace(/\D/g, '') }))}
          />
          {was('reward') !== null && <span className="was amber mono">WAS {auecWas(was('reward'))}</span>}
          {problems.reward && <span className="amber">{problems.reward}</span>}
        </label>
        {contract?.status === 'active' && (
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
        <button
          type="button"
          className="primary touch-target"
          disabled={busy || invalid || commands.length === 0}
          onClick={() => {
            if (beforeApply && !beforeApply()) return
            void run(commands, true, onClose, read?.id)
          }}
        >
          APPLY &amp; RECALCULATE
        </button>
        <button type="button" className="touch-target" onClick={onClose}>
          DISCARD
        </button>
      </footer>
    </aside>
  )
}
