import { useEffect, useMemo, useRef, useState } from 'react'
import type { Command } from '@core/model/commands'
import { soleLeg } from '@core/model/legs'
import { BOX_SIZES, type Objective } from '@core/model/types'
import { isDestinationPlaceholder, PLACEHOLDER_ASSUMED_NOTE } from '@core/reader/normalize'
import type { ReadResult } from '@core/reader/types'
import { useBca } from '../BcaProvider'
import { useEscClose } from '../nav/escClaim'
import { useDrawerFocus } from '../nav/modalFocus'
import { ConflictList } from './manifest/ConflictList'
import { ImpactPreview, type PreviewState } from './manifest/ImpactPreview'
import { LocationPicker } from './manifest/LocationPicker'
import { addedRowProblems, applyFixEdits, buildFixCommands, fixProblems, messageOf, nextDraftId, rawWhileRead, type FixEdits, type FixObjective, type FixValues } from './manifest/manifestModel'
import { PickupProposals } from './PickupProposals'
import { initialSkips, planLegs, skipKey, skippedOf } from './readLegs'
import { checkReadTarget, draftFromRead, fixFrame, hasReadData, readTargets, type ReadDraft } from './readModel'
import { planAutoApply } from './autoApply'
import { Tip } from '../help/Tip'
import { auecText } from './manifest/runsModel'
import { selectOnFocusProps } from './selectOnFocus'
import { Stepper } from './Stepper'
import { CaptureThumb } from './CaptureThumb'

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

/** CAPTURE FROM SCREEN found the freight terminal instead of a contract */
export const FILL_GOT_FREIGHT = 'THE CAPTURE IS THE FREIGHT MANAGER, NOT A CONTRACT — NOTHING WAS FILLED'
/** a row whose destination the game did not name: it is applied, and the destination waits for the owner (RRF-R3) */
export const DESTINATION_PENDING_NOTE = 'GAME DID NOT NAME THE DESTINATION — APPLY KEEPS THE REST; SET IT WHEN YOU KNOW IT'
/** a CAPTURE FROM SCREEN that read another contract (its title): nothing is filled, and the read waits in its banner (RRF-R1) */
export const fillElsewhereNotice = (title: string | null, applied = false): string =>
  `READ WAS FOR ${title === null ? 'ANOTHER CONTRACT' : title.toUpperCase()} — ${applied ? 'APPLIED THERE; NOTHING WAS FILLED HERE' : 'NOTHING WAS FILLED; REVIEW IT FROM ITS READ BANNER'}`
/** a CAPTURE FROM SCREEN whose title is only near another contract's (a misread): it fills this editor, and says so */
export const fillNearNotice = (title: string): string => `READ TITLE IS NEAR ${title.toUpperCase()} — CHECK IT IS THIS CONTRACT BEFORE APPLY`

/** the log changed the contract's objectives under rows this edit drafted (CF-R20) */
const reframedNotice = (read: boolean): string =>
  `THE GAME LOG CHANGED THIS CONTRACT'S DESTINATIONS — ${read ? 'THE READ WAS DRAFTED AGAIN' : 'ADD YOUR NEW DESTINATIONS AGAIN'}; CHECK BEFORE APPLY`

/** a WAS reward reads as every aUEC amount does: 210,000 */
const auecWas = (value: string | null): string => (value !== null && /^\d+$/.test(value) ? auecText(Number(value)) : (value ?? ''))

export function QuickFix({ contractId, onClose, track = passThrough, read, newContractId, onAddAsNew, beforeApply, notice = null, restore = false }: QuickFixProps): React.JSX.Element {
  const { state, settings, locations, send, sendBatch, preview, openContractDetail, readNow, restoreRead, connected } = useBca()
  const autoAdd = settings?.capture.autoAddClean === true
  useEscClose(onClose)
  // the focus moves into the drawer on open and back to its opener on close
  const drawerRef = useDrawerFocus()
  const isNew = contractId === 'new'
  const [newId] = useState(() => newContractId ?? crypto.randomUUID())
  const [acceptedAt] = useState(() => new Date().toISOString())
  const contract = isNew ? null : (state?.contracts[contractId] ?? null)
  // a contract the log gave no objectives drafts its first one; a read of a new contract drafts one per objective read
  /** CAPTURE FROM SCREEN's read: it fills the fields (amber until applied) and replaces any read under review */
  const [captured, setCaptured] = useState<ReadResult | null>(null)
  const source = captured ?? read ?? null
  const { base: frameBase, objectiveIds: frameIds } = fixFrame(contract, isNew, newId, source?.fields.objectives.length ?? 0)
  /** destination rows the owner added with + DESTINATION, in order */
  const [added, setAdded] = useState<string[]>([])
  /** drafted rows the owner removed (a capture's rows on a contract the log gave none, a new contract's) */
  const [removed, setRemoved] = useState<string[]>([])
  /** an added row's pickup copied from the row before it, while the owner keeps it: "SAME AS DESTINATION n" */
  const [copied, setCopied] = useState<Record<string, { from: string; pickup: string }>>({})
  const objectiveIds = [...frameIds.filter((id) => !removed.includes(id)), ...added]
  const base: FixValues = {
    ...frameBase,
    objectives: { ...frameBase.objectives, ...Object.fromEntries(added.map((id) => [id, { commodity: '', scuTotal: null, pickup: null, destination: null }])) }
  }
  const savedIds = new Set(contract?.objectives.map((o) => o.id) ?? [])
  /** a row this edit adds to an existing contract (not saved yet) */
  const isAddedRow = (id: string): boolean => contract !== null && !savedIds.has(id)
  /** the draft a read gives, against the contract as it is now */
  const draftOf = (r: ReadResult | undefined | null): ReadDraft | null => {
    if (!r) return null
    const frame = fixFrame(contract, isNew, newId, r.fields.objectives.length)
    return draftFromRead(r, readTargets(r, contract, frame.objectiveIds))
  }
  const [draft, setDraft] = useState<ReadDraft | null>(() => draftOf(read))
  const [edits, setEdits] = useState<FixEdits>(draft?.edits ?? { objectives: {} })
  /** proposed pickups the owner leaves out (the reader's unsure ones start out left out) */
  const [skipped, setSkipped] = useState<Set<string>>(() => initialSkips(draft?.legs ?? {}))
  const toggleSkip = (key: string): void => setSkipped((s) => (s.has(key) ? new Set([...s].filter((k) => k !== key)) : new Set(s).add(key)))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pv, setPv] = useState<PreviewState>({ status: 'idle' })
  /** the contract's objectives the drawer's rows were drafted against (a read, a capture, + DESTINATION) */
  const shape = contract?.objectives.map((o) => o.id).join('|') ?? ''
  const [draftedOn, setDraftedOn] = useState(shape)
  /** the log changed the contract's objectives under drafted rows, which were drafted again (CF-R20) */
  const [reframed, setReframed] = useState<string | null>(null)
  const locationById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])

  const now = applyFixEdits(base, edits, objectiveIds)
  const prefilled = applyFixEdits(base, draft?.edits ?? { objectives: {} }, objectiveIds)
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
  /** the capture prefilled this value and the owner has not changed it: amber until APPLY */
  const fromCapture = (key: string): boolean => {
    if (!captured || !draft) return false
    const cut = key.lastIndexOf('.')
    if (cut < 0) return key in draft.edits && (key === 'reward' ? now.reward === prefilled.reward : now.maxBoxSize === prefilled.maxBoxSize)
    const id = key.slice(0, cut)
    const field = key.slice(cut + 1) as keyof FixObjective
    return field in (draft.edits.objectives[id] ?? {}) && now.objectives[id]?.[field] === prefilled.objectives[id]?.[field]
  }
  /** amber: the reader was unsure, its value disagrees with the contract, or it came from CAPTURE FROM SCREEN */
  const check = (key: string): boolean => unsure(key) || disagrees(key) || fromCapture(key)

  /** fills the fields from a read (CAPTURE FROM SCREEN), or back to the read under review / the contract (null) */
  const fillFrom = (r: ReadResult | null): void => {
    const next = draftOf(r ?? read)
    setCaptured(r)
    setDraft(next)
    setEdits(next?.edits ?? { objectives: {} })
    setSkipped(initialSkips(next?.legs ?? {}))
    // the read's rows replace the drawer's: rows added or removed by hand go with the values they held
    setAdded([])
    setRemoved([])
    setCopied({})
    setDraftedOn(shape)
    setReframed(null)
  }
  /**
   * The game log gave the contract objectives (or others) while this edit holds rows it drafted: a read drafted on a
   * contract with none, or + DESTINATION rows, whose ids the log's objectives may now have. They are never reshaped
   * silently (CF-R20): a read or capture is drafted again against the contract as it is, rows added by hand are
   * cleared, and the drawer says so.
   */
  useEffect(() => {
    if (shape === draftedOn) return
    const readRows = draftedOn === '' && contract !== null && (source?.fields.objectives.length ?? 0) > 0
    setDraftedOn(shape)
    // an APPLY of this drawer changes them itself: it closes
    if (busy || (!readRows && added.length === 0)) return
    if (source) fillFrom(captured)
    else {
      for (const id of added) removeRow(id)
    }
    setReframed(reframedNotice(source !== null))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the contract's objectives change
  }, [shape])
  /**
   * this render's fillFrom and shape: a capture's read arrives after an await, and is drafted against the contract as
   * it is then, never as it was when CAPTURE FROM SCREEN was pressed (CF-R20)
   */
  const latest = useRef({ fillFrom, shape })
  latest.current = { fillFrom, shape }
  /** a CAPTURE FROM SCREEN is waiting for its read */
  const [capturing, setCapturing] = useState(false)
  /**
   * CAPTURE FROM SCREEN: the read comes back to this editor only, with the ack (CF-R15); it never replaces the read
   * under review, here or on another device. A refusal, a failed read or a freight terminal read is said here.
   */
  const capture = async (): Promise<void> => {
    const askedOn = shape
    setCapturing(true)
    setError(null)
    try {
      const ack = await readNow({ contractId, mode: 'fill' })
      const r = ack.read
      // the screen showed another contract: its read is that contract's, never this editor's (RRF-R1). Only an exact
      // title sends it there: an untargeted read never matches a near title, so one only near another contract's would
      // come back as a new contract (RVF-R2); it fills this editor, amber, with a note
      const elsewhere = r && state && hasReadData(r) ? checkReadTarget(r, state) : null
      const near = elsewhere?.kind === 'other' || elsewhere?.kind === 'others' ? elsewhere.near === true : false
      if (r && state && !near && (elsewhere?.kind === 'other' || elsewhere?.kind === 'others')) {
        const { target: _asked, ...untargeted } = r
        restoreRead(untargeted)
        // App applies it there on its own when AUTO-ADD CLEAN SCANS is on and the read is clean (the same plan)
        const applied = autoAdd && planAutoApply(untargeted, state, locationById, new Date().toISOString()).ok
        setError(fillElsewhereNotice(elsewhere.kind === 'other' ? (state.contracts[elsewhere.id]?.title ?? null) : r.fields.title, applied))
      } else if (r && hasReadData(r)) {
        latest.current.fillFrom(r)
        // the log changed the contract's objectives while the read ran: drafted against them, and the drawer says so
        if (latest.current.shape !== askedOn) setReframed(reframedNotice(true))
        if (near && elsewhere && (elsewhere.kind === 'other' || elsewhere.kind === 'others')) {
          setError(fillNearNotice(elsewhere.kind === 'other' ? (state?.contracts[elsewhere.id]?.title ?? r.fields.title ?? '') : (r.fields.title ?? '')))
        }
      } else if (r?.freight) setError(FILL_GOT_FREIGHT)
      else if (r) setError(`READ FAILED · ${r.error ?? ack.error ?? 'NOTHING RECOGNIZED — CHECK THE CROP'}`)
      else if (!ack.ok) setError(ack.error ?? 'READ FAILED')
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setCapturing(false)
    }
  }
  const editObjective = (id: string, patch: Partial<FixObjective>): void =>
    setEdits((e) => ({ ...e, objectives: { ...e.objectives, [id]: { ...e.objectives[id], ...patch } } }))
  /** + DESTINATION: a blank row whose pickup is the previous row's, which the owner can change */
  const addDestination = (): void => {
    const id = nextDraftId(contract?.id ?? newId, [...frameIds, ...added])
    const previous = objectiveIds.at(-1)
    const pickup = previous === undefined ? null : (now.objectives[previous]?.pickup ?? null)
    setAdded((a) => [...a, id])
    if (previous !== undefined && pickup !== null) {
      editObjective(id, { pickup })
      setCopied((c) => ({ ...c, [id]: { from: previous, pickup } }))
    }
  }
  /** ✕ on a row this edit drafted: its values go with it */
  const removeRow = (id: string): void => {
    if (added.includes(id)) setAdded((a) => a.filter((x) => x !== id))
    else setRemoved((r) => [...r, id])
    setEdits((e) => ({ ...e, objectives: Object.fromEntries(Object.entries(e.objectives).filter(([k]) => k !== id)) }))
    setCopied((c) => Object.fromEntries(Object.entries(c).filter(([k]) => k !== id)))
  }

  /** the read's placeholder texts name a place only while the owner keeps the read's value there (CF-R18) */
  const rawNow = draft ? rawWhileRead(draft.raw, now, prefilled) : undefined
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
    raw: rawNow,
    ...(contract && { added: objectiveIds.filter((id) => !savedIds.has(id)) })
  })
  const commands: Command[] = restore && contract ? [{ type: 'contract.restore', origin: 'user', id: contract.id }, ...edited] : edited
  const commandKey = JSON.stringify(commands)
  const problems = fixProblems(contract, edits)
  const rowProblems = addedRowProblems({ contract, now, rows: objectiveIds, locations: locationById, raw: rawNow })
  const invalid = Object.keys(problems.commodity).length > 0 || problems.reward !== null || Object.keys(rowProblems).length > 0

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
      <aside ref={drawerRef} className="drawer panel" role="dialog" tabIndex={-1} aria-label="Fix contract">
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
  const addButton = (
    <Tip help="fix.addDestination" button>
      <button type="button" className="touch-target fix-add" disabled={busy} onClick={addDestination}>
        + DESTINATION
      </button>
    </Tip>
  )
  const shownRead = read ?? source
  return (
    <aside ref={drawerRef} className="drawer panel" role="dialog" tabIndex={-1} aria-label={isNew ? 'New contract' : `Fix contract ${contract?.title ?? ''}`}>
      <header className="drawer-head">
        <div>
          <h2>{isNew ? 'NEW CONTRACT' : 'FIX CONTRACT'}</h2>
          {contract && <p className="label mono">{contract.title}</p>}
        </div>
        {contract && (
          <Tip help="fix.capture" button>
            <button type="button" className="primary touch-target" disabled={capturing || busy || !connected} onClick={() => void capture()}>
              {capturing ? 'READING…' : 'CAPTURE FROM SCREEN'}
            </button>
          </Tip>
        )}
        <button type="button" className="touch-target" aria-label="Close" onClick={onClose}>
          ✕
        </button>
      </header>
      {/* the capture of the read under review, else of CAPTURE FROM SCREEN's read */}
      {shownRead && <CaptureThumb readId={shownRead.id} size="group" />}

      {captured ? (
        <p className="label amber">FROM SCREEN CAPTURE · AMBER = FROM THE CAPTURE · NOTHING IS SAVED BEFORE APPLY</p>
      ) : (
        read && <p className="label amber">FROM SCREEN READ · AMBER = CHECK BEFORE APPLY</p>
      )}
      {notice && (
        <p role="status" className="amber">
          {notice}
        </p>
      )}
      {reframed && (
        <p role="status" className="amber">
          {reframed}
        </p>
      )}
      {onAddAsNew && (
        <button type="button" className="touch-target" onClick={onAddAsNew}>
          ADD AS NEW CONTRACT
        </button>
      )}

      {contract && <ConflictList contract={contract} locations={locationById} disabled={busy} onResolve={(cmd) => void run([cmd], false)} />}

      <div className="drawer-body">
        {contract && objectiveIds.length === 0 ? (
          <div className="fix-empty" role="group" aria-label="NO DESTINATIONS YET">
            <p className="label">NO DESTINATIONS YET</p>
            {addButton}
          </div>
        ) : (
          <>
            {objectiveIds.map((id, i) => {
              const o = now.objectives[id]!
              const live = contract?.objectives.find((x) => x.id === id)
              const sfx = multi ? ` ${i + 1}` : ''
              const proposed = legRows(id, live)
              const isNewRow = isAddedRow(id)
              const name = `DESTINATION ${i + 1}${isNewRow ? ' · NEW' : ''}`
              // saved objectives stay (no command removes one); a new contract keeps at least one row
              const removable = contract ? isNewRow : objectiveIds.length > 1
              const copy = copied[id]
              const sameAs = copy && o.pickup === copy.pickup && objectiveIds.includes(copy.from) ? objectiveIds.indexOf(copy.from) + 1 : null
              return (
                <fieldset key={id} className={`fix-objective ${isNewRow ? 'new' : ''}`.trim()} aria-label={name}>
                  <div className="fix-dest-head">
                    <span className="label">{name}</span>
                    {removable && (
                      <button type="button" className="touch-target" aria-label={`Remove destination ${i + 1}`} disabled={busy} onClick={() => removeRow(id)}>
                        ✕
                      </button>
                    )}
                  </div>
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
                    <span className="label">TOTAL SCU (CONTRACT)</span>
                    <div>
                      <div className={`scu-line ${check(`${id}.scuTotal`) ? 'unsure' : ''}`}>
                        <Stepper label={`SCU${sfx}`} value={o.scuTotal ?? 0} min={1} max={9999} step={1} bigStep={10} amberWhenEdited onCommit={(v) => editObjective(id, { scuTotal: v })} />
                        {live && o.scuTotal !== live.scuTotal && <span className="was amber mono">WAS {live.scuTotal}</span>}
                      </div>
                      <p className="label">ANY AMOUNT — BOX SIZE IS MAX BOX SIZE BELOW</p>
                    </div>
                  </div>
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
                    {o.destination === null && isDestinationPlaceholder(rawNow?.[id]?.destination) && <span className="amber">{DESTINATION_PENDING_NOTE}</span>}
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
                    {sameAs !== null && <span className="label">SAME AS DESTINATION {sameAs}</span>}
                  </div>
                  {rowProblems[id] && <p className="amber fix-row-problem">{rowProblems[id]}</p>}
                </fieldset>
              )
            })}
            {addButton}
          </>
        )}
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
            // a capture inside a review names the read under review: that review is what every device shows, and APPLY
            // settles it everywhere (CF-R15); a capture on its own names itself
            void run(commands, true, onClose, read?.id ?? source?.id)
          }}
        >
          APPLY &amp; RECALCULATE
        </button>
        {captured ? (
          // the capture's values go; the drawer stays open on the contract (or the read under review)
          <button type="button" className="touch-target" disabled={busy} onClick={() => fillFrom(null)}>
            DISCARD CHANGES
          </button>
        ) : (
          <button type="button" className="touch-target" onClick={onClose}>
            DISCARD
          </button>
        )}
      </footer>
    </aside>
  )
}
