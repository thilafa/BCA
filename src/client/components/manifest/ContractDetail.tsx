import { useEffect, useMemo, useRef, useState } from 'react'
import type { Command } from '@core/model/commands'
import { completionSummary } from '@core/model/complete'
import { codeOf, commodityCodes } from '@core/model/commodityCodes'
import { BOX_SIZES, type Contract, type Objective } from '@core/model/types'
import { isLocationPlaceholder, PLACEHOLDER_ASSUMED_NOTE, PLACEHOLDER_LOCATION } from '@core/reader/normalize'
import { useBca } from '../../BcaProvider'
import { useEscClose } from '../../nav/escClaim'
import { useDrawerFocus } from '../../nav/modalFocus'
import { CaptureThumb } from '../CaptureThumb'
import { CargoMark } from '../CargoMark'
import type { Track } from '../QuickFix'
import { ENGINE_LABELS } from '../readModel'
import { logClock } from '../route/routeModel'
import { ImpactPreview, type PreviewState } from './ImpactPreview'
import { selectOnFocusProps } from '../selectOnFocus'
import { LocationPicker } from './LocationPicker'
import {
  addDraftLeg,
  draftAmounts,
  drawerCommands,
  emptyDraft,
  emptyFields,
  fieldProblems,
  initialDrafts,
  overTotalMessage,
  removeDraftLeg,
  shownLegs,
  sourceTag,
  validScuTotal,
  type FieldDrafts,
  type LegDraft,
  type LegDrafts,
  type ObjectiveDraft,
  type SourceTag
} from './contractDetailModel'
import { locationColorVar } from '../locationColors'
import { messageOf } from './manifestModel'
import { auecText } from './runsModel'

export interface ContractDetailProps {
  contractId: string
  onClose: () => void
  /** wraps the user batch so the screen can announce a resulting route change */
  track?: Track
}

const passThrough: Track = (run) => run()

const digitsOf = (text: string): string => text.replace(/\D/g, '')

/** A value's source tag (READ, LOG, amber EDITED) after it; nothing when it has no provenance. */
function SrcTag({ tag }: { tag: SourceTag | null }): React.JSX.Element | null {
  if (tag === null) return null
  return <span className={`src-tag mono ${tag === 'EDITED' ? 'amber' : ''}`}>{tag}</span>
}

/** A bordered group of the drawer with its heading row (mockup B). */
function Group({ title, tone, aside, className = '', children }: { title: string; tone?: 'pick' | 'drop'; aside?: string; className?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <section className="drawer-group" aria-label={title}>
      <div className="group-head">
        <h3 className={tone}>{title}</h3>
        {aside && <span className="label aside">{aside}</span>}
      </div>
      <div className={`group-body ${className}`}>{children}</div>
    </section>
  )
}

/** The newest read's heading aside: `<ENGINE> · <HH:MM> · <s.s> S`, from what the link still knows. */
function readAside(read: NonNullable<Contract['reads']>[number]): string | undefined {
  const parts = [read.engine && ENGINE_LABELS[read.engine], read.readAt && logClock(read.readAt), read.ms !== undefined && `${(read.ms / 1000).toFixed(1)} S`]
  const known = parts.filter((p): p is string => typeof p === 'string')
  return known.length > 0 ? known.join(' · ') : undefined
}

/**
 * A contract in groups (mockup B): CONTRACT (title, reward, max box), READ (the capture it was read from), ↑ PICK UP
 * and ↓ DROP OFF, all editable as one batch. Nothing is sent before APPLY & RECALCULATE. Standalone: it only needs a
 * contract id.
 */
export function ContractDetail({ contractId, onClose, track = passThrough }: ContractDetailProps): React.JSX.Element {
  const { state, status, locations, send, sendBatch, preview, reportRead } = useBca()
  useEscClose(onClose)
  // the focus moves into the drawer on open and back to its opener on close
  const drawerRef = useDrawerFocus()
  const contract = state?.contracts[contractId] ?? null
  const [drafts, setDrafts] = useState<LegDrafts>(() => (contract ? initialDrafts(contract) : {}))
  const [fields, setFields] = useState<FieldDrafts>(emptyFields)
  /** the location list that is open: `<objectiveId>/<legId>` for a pickup, `dest/<objectiveId>` for a drop-off */
  const [picking, setPicking] = useState<string | null>(null)
  /** + PICKUP with several deliveries asks which one */
  const [choosing, setChoosing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [reporting, setReporting] = useState(false)
  /** the read reported from this drawer: REPORTED at once, before the status snapshot names it */
  const [reportedHere, setReportedHere] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pv, setPv] = useState<PreviewState>({ status: 'idle' })
  /** ABANDON CONTRACT asks inline before it sends */
  const [confirmAbandon, setConfirmAbandon] = useState(false)
  /** COMPLETE CONTRACT asks inline before it sends (CC-R1), its CANCEL focused */
  const [confirmComplete, setConfirmComplete] = useState(false)
  const completeCancel = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (confirmComplete) completeCancel.current?.focus()
  }, [confirmComplete])
  const locationById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])
  const standIn = useMemo(() => locations.find((l) => l.name === PLACEHOLDER_LOCATION)?.id ?? null, [locations])
  /** the place stands in for the game's location placeholder it was read as: a small amber note */
  const assumedNote = (location: string | null, raw: string | null): React.JSX.Element | null =>
    location !== null && location === standIn && isLocationPlaceholder(raw) ? <small className="was amber mono">{PLACEHOLDER_ASSUMED_NOTE}</small> : null

  const commands: Command[] = contract && state ? drawerCommands(contract, state, drafts, fields) : []
  const commandKey = JSON.stringify(commands)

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

  if (!contract || !state) {
    return (
      <aside ref={drawerRef} className="drawer panel" role="dialog" tabIndex={-1} aria-label="Contract">
        <p className="amber">This contract no longer exists.</p>
        <button type="button" className="touch-target" onClick={onClose}>
          CLOSE
        </button>
      </aside>
    )
  }

  const codes = commodityCodes(state)
  const nameOf = (id: string | null): string | null => (id === null ? null : (locationById.get(id)?.name ?? id))
  const edit = (objectiveId: string, fn: (draft: ObjectiveDraft) => ObjectiveDraft): void =>
    setDrafts((d) => ({ ...d, [objectiveId]: fn(d[objectiveId] ?? emptyDraft()) }))
  /** changes one pickup of the draft */
  const editLeg = (objectiveId: string, legId: string, patch: Partial<LegDraft>): void =>
    edit(objectiveId, (d) => ({ ...d, legs: d.legs.map((x) => (x.id === legId ? { ...x, ...patch } : x)) }))
  /** changes one objective's drafted commodity, destination or total */
  const editObjective = (objectiveId: string, patch: FieldDrafts['objectives'][string]): void =>
    setFields((f) => ({ ...f, objectives: { ...f.objectives, [objectiveId]: { ...f.objectives[objectiveId], ...patch } } }))
  const drafted = (o: Objective): { commodity: string; destination: string | null; scuTotal: number } => {
    const d = fields.objectives[o.id]
    return { commodity: d?.commodity ?? o.commodity, destination: d?.destination !== undefined ? d.destination : o.destination, scuTotal: d?.scuTotal ?? o.scuTotal }
  }
  const destinationName = (o: Objective): string => {
    const dest = drafted(o).destination
    return nameOf(dest) ?? (dest === o.destination ? o.rawDestination : null) ?? 'NO DESTINATION'
  }
  const legsOf = (o: Objective): LegDraft[] => shownLegs(contract, o.id, drafts[o.id] ?? emptyDraft(), state.collected)
  /** the total the pickups are checked against: the drafted one once it is a valid total */
  const checkedTotal = (o: Objective): number => (validScuTotal(drafted(o).scuTotal) ? drafted(o).scuTotal : o.scuTotal)
  const problems = contract.objectives.map((o) => overTotalMessage(o, legsOf(o), checkedTotal(o)))
  /** drafted values the reducer would refuse: marked at their field, and APPLY waits */
  const refused = fieldProblems(contract, fields)
  const invalid = problems.some((p) => p !== null) || refused.title !== null || Object.values(refused.objectives).some((x) => x.commodity !== null || x.scuTotal !== null)
  const several = contract.objectives.length > 1

  const apply = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const result = await track(() => sendBatch(commands))
      if (!result.ok) setError(result.error ?? 'The server rejected the change')
      else onClose()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  /**
   * ABANDON CONTRACT: the contract ends as abandoned (contract.ended), so UNDO brings it back and the log can still
   * match it later; it leaves the route and the hold plan and stays in FINISHED. COMPLETE CONTRACT ends it as completed
   * the same way (CC-R1); the server records its cargo still aboard as delivered (CC-R2).
   */
  const end = async (status: 'abandoned' | 'completed'): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const result = await track(() => send({ type: 'contract.ended', origin: 'user', id: contract.id, status }))
      if (!result.ok) setError(result.error ?? 'The server rejected the change')
      else onClose()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }
  const aboardScu = contract.objectives.reduce((sum, o) => sum + (state.aboard[o.id] ?? 0), 0)
  const completion = completionSummary(state, contract)

  /** REPORT READ: keeps the read's capture with a report naming this contract (allowed from a paired tablet) */
  const report = async (readId: string): Promise<void> => {
    setReporting(true)
    setError(null)
    try {
      const result = await reportRead(readId, contract.id)
      if (!result.ok) setError(result.error ?? 'The server rejected the report')
      else setReportedHere(readId)
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setReporting(false)
    }
  }

  // ---- CONTRACT ----
  const title = fields.title ?? contract.title
  const reward = fields.reward !== undefined ? fields.reward : contract.reward
  const maxBox = fields.maxBoxSize ?? contract.maxBoxSize
  const tagOf = (path: 'title' | 'reward' | 'maxBoxSize', changed: boolean): SourceTag | null => (changed ? 'EDITED' : sourceTag(contract, path))
  const contractGroup = (
    <Group title="CONTRACT" aside={`${contract.status.toUpperCase()} · ACCEPTED ${logClock(contract.acceptedAt)}`}>
      <div className="group-field">
        <label className="label" htmlFor="drawer-title">
          TITLE
        </label>
        <div className="group-unit">
          <input
            id="drawer-title"
            className={`field-input group-grow ${refused.title ? 'amber' : ''}`}
            aria-invalid={refused.title !== null}
            value={title}
            onChange={(e) => setFields((f) => ({ ...f, title: e.target.value }))}
          />
          <SrcTag tag={tagOf('title', title !== contract.title)} />
        </div>
      </div>
      {refused.title && (
        <p role="alert" className="red">
          {refused.title}
        </p>
      )}
      <div className="group-field">
        <label className="label" htmlFor="drawer-reward">
          REWARD
        </label>
        <div className="group-unit">
          <input
            id="drawer-reward"
            className="field-input mono reward-input"
            inputMode="numeric"
            placeholder="—"
            {...selectOnFocusProps}
            value={reward === null ? '' : auecText(reward)}
            onChange={(e) => {
              const digits = digitsOf(e.target.value).slice(0, 10)
              setFields((f) => ({ ...f, reward: digits === '' ? null : Number(digits) }))
            }}
          />
          <span className="label">aUEC</span>
          <SrcTag tag={tagOf('reward', reward !== null && reward !== contract.reward)} />
        </div>
      </div>
      <div className="group-field">
        <span className="label">MAX BOX</span>
        <div className="group-unit">
          <div className="box-sizes" role="group" aria-label="MAX BOX">
            {BOX_SIZES.map((n) => (
              <button
                key={n}
                type="button"
                className={`touch-target mono ${maxBox === n ? 'primary' : ''}`}
                aria-label={`Max box size ${n}`}
                aria-pressed={maxBox === n}
                onClick={() => setFields((f) => ({ ...f, maxBoxSize: n }))}
              >
                {n}
              </button>
            ))}
          </div>
          {maxBox === null ? (
            <span className="mono value-missing" aria-label="NOT KNOWN">
              —
            </span>
          ) : (
            <SrcTag tag={tagOf('maxBoxSize', maxBox !== contract.maxBoxSize)} />
          )}
        </div>
      </div>
    </Group>
  )

  // ---- READ ----
  const newest = contract.reads?.at(-1)
  const reported = newest !== undefined && (reportedHere === newest.id || (status?.reportedReads ?? []).includes(newest.id))
  const readGroup = (
    <Group title="READ" aside={newest && readAside(newest)} className="read-group">
      {newest ? (
        <CaptureThumb readId={newest.id} size="group" caption="THE CAPTURE THIS CONTRACT WAS READ FROM">
          {reported ? (
            <button type="button" className="touch-target" disabled>
              REPORTED
            </button>
          ) : (
            <button type="button" className="touch-target amber" disabled={reporting} onClick={() => void report(newest.id)}>
              REPORT READ
            </button>
          )}
        </CaptureThumb>
      ) : (
        <p className="label">{contract.origin === 'log' ? 'FROM THE GAME LOG' : 'NO READ'}</p>
      )}
    </Group>
  )

  // ---- ↑ PICK UP ----
  const pickupRows = (o: Objective, oi: number): React.JSX.Element[] => {
    const legs = legsOf(o)
    const amounts = draftAmounts(o, legs, checkedTotal(o))
    const mark = codeOf(codes, o.commodity)
    return legs.flatMap((l, i) => {
      const tag = several ? `Pickup ${i + 1} · ${oi + 1}` : `Pickup ${i + 1}`
      const amount = amounts[i]!
      const collected = state.collected[l.id] ?? 0
      const key = `${o.id}/${l.id}`
      const row = (
        <tr key={l.id} aria-label={tag}>
          <td>
            <div className="group-cargo">
              <CargoMark mark={mark} commodity={o.commodity} />
              <button
                type="button"
                className={`cell-btn touch-target ${l.location === null ? 'amber' : ''}`}
                style={l.location ? { color: locationColorVar(l.location) } : undefined}
                aria-label={`${tag} location`}
                aria-expanded={picking === key}
                onClick={() => setPicking(picking === key ? null : key)}
              >
                {nameOf(l.location) ?? (l.rawLocation ? `'${l.rawLocation}'` : 'NO LOCATION')}
              </button>
            </div>
            {several && <small className="label pick-for">{`FOR ${destinationName(o)}`}</small>}
            {assumedNote(l.location, l.rawLocation)}
          </td>
          <td>
            <div className="scu-line">
              <input
                className={`field-input mono touch-target ${amount.kind === 'known' ? '' : 'amber'}`}
                inputMode="numeric"
                aria-label={`${tag} SCU`}
                placeholder={String(amount.scu)}
                {...selectOnFocusProps}
                value={l.scu === null ? '' : String(l.scu)}
                onChange={(e) => {
                  const digits = digitsOf(e.target.value).slice(0, 5)
                  editLeg(o.id, l.id, { scu: digits === '' ? null : Number(digits), scuEdited: true })
                }}
              />
              {amount.kind !== 'known' && (
                <>
                  <span className="est-badge amber mono">{amount.kind === 'deduced' ? 'DEDUCED' : 'EST'}</span>
                  <span className="mono amber">{amount.scu}</span>
                </>
              )}
            </div>
          </td>
          <td className="mono">{collected}</td>
          <td>
            <button
              type="button"
              className="touch-target"
              title="Nothing more here: the amount becomes what was collected"
              disabled={l.scu === collected}
              onClick={() => editLeg(o.id, l.id, { scu: collected, scuEdited: true })}
            >
              NONE HERE
            </button>
          </td>
          <td>
            <button
              type="button"
              className="touch-target"
              aria-label={`Remove pickup ${i + 1}${several ? ` · ${oi + 1}` : ''}`}
              disabled={collected > 0 || legs.length === 1}
              onClick={() => edit(o.id, (d) => removeDraftLeg(d, l.id))}
            >
              ✕
            </button>
          </td>
        </tr>
      )
      if (picking !== key) return [row]
      return [
        row,
        <tr key={`${l.id}/picker`}>
          <td colSpan={5}>
            <LocationPicker
              label={tag}
              value={l.location}
              raw={l.rawLocation}
              locations={locations}
              onChange={(id) => {
                editLeg(o.id, l.id, { location: id, locationEdited: true })
                setPicking(null)
              }}
            />
          </td>
        </tr>
      ]
    })
  }
  const addPickup = (objectiveId: string): void => {
    edit(objectiveId, addDraftLeg)
    setChoosing(false)
  }
  const pickGroup = (
    <Group title="↑ PICK UP" tone="pick">
      <table className="detail-table" aria-label="PICK UP">
        <thead>
          <tr>
            {['CARGO · LOCATION', 'SCU', 'DONE', '', ''].map((h, i) => (
              <th key={i} className="label">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{contract.objectives.flatMap(pickupRows)}</tbody>
      </table>
      <button type="button" className="touch-target group-add" aria-expanded={several ? choosing : undefined} onClick={() => (several ? setChoosing(!choosing) : addPickup(contract.objectives[0]!.id))}>
        + PICKUP
      </button>
      {several && choosing && (
        <div className="group-choose" role="group" aria-label="Add a pickup for">
          {contract.objectives.map((o) => (
            <button key={o.id} type="button" className="touch-target" onClick={() => addPickup(o.id)}>
              {`FOR ${destinationName(o)}`}
            </button>
          ))}
        </div>
      )}
      {problems.map(
        (p, i) =>
          p && (
            <p key={contract.objectives[i]!.id} role="alert" className="red">
              {several ? `FOR ${destinationName(contract.objectives[i]!)}: ${p}` : p}
            </p>
          )
      )}
    </Group>
  )

  // ---- ↓ DROP OFF ----
  const dropRows = (o: Objective, oi: number): React.JSX.Element[] => {
    const tag = `Drop-off ${oi + 1}`
    const key = `dest/${o.id}`
    const d = drafted(o)
    const bad = refused.objectives[o.id]
    const row = (
      <tr key={o.id} aria-label={tag}>
        <td>
          <div className="group-cargo">
            <CargoMark mark={codeOf(codes, o.commodity)} commodity={o.commodity} />
            <input
              className={`field-input drop-commodity ${bad?.commodity ? 'amber' : ''}`}
              aria-label={`${tag} commodity`}
              aria-invalid={Boolean(bad?.commodity)}
              value={d.commodity}
              onChange={(e) => editObjective(o.id, { commodity: e.target.value })}
            />
          </div>
          {bad?.commodity && (
            <p role="alert" className="red">
              {bad.commodity}
            </p>
          )}
          <button
            type="button"
            className={`cell-btn touch-target ${d.destination === null ? 'amber' : ''}`}
            style={d.destination ? { color: locationColorVar(d.destination) } : undefined}
            aria-label={`${tag} destination`}
            aria-expanded={picking === key}
            onClick={() => setPicking(picking === key ? null : key)}
          >
            {destinationName(o)}
          </button>
          {assumedNote(d.destination, o.rawDestination)}
        </td>
        <td>
          <input
            className={`field-input mono touch-target ${bad?.scuTotal ? 'amber' : ''}`}
            inputMode="numeric"
            aria-label={`${tag} SCU`}
            aria-invalid={Boolean(bad?.scuTotal)}
            {...selectOnFocusProps}
            value={Number.isNaN(d.scuTotal) ? '' : String(d.scuTotal)}
            onChange={(e) => {
              // an emptied box drafts NaN: it stays empty while the owner retypes, and APPLY waits
              const digits = digitsOf(e.target.value).slice(0, 5)
              editObjective(o.id, { scuTotal: digits === '' ? Number.NaN : Number(digits) })
            }}
          />
          {bad?.scuTotal && (
            <p role="alert" className="red">
              {bad.scuTotal}
            </p>
          )}
        </td>
        <td className="mono">{state.delivered[o.id] ?? 0}</td>
      </tr>
    )
    if (picking !== key) return [row]
    return [
      row,
      <tr key={`${o.id}/picker`}>
        <td colSpan={3}>
          <LocationPicker
            label={tag}
            value={d.destination}
            raw={o.rawDestination}
            locations={locations}
            onChange={(id) => {
              editObjective(o.id, { destination: id })
              setPicking(null)
            }}
          />
        </td>
      </tr>
    ]
  }
  const dropGroup = (
    <Group title="↓ DROP OFF" tone="drop">
      <table className="detail-table" aria-label="DROP OFF">
        <thead>
          <tr>
            {['CARGO · DESTINATION', 'SCU', 'DONE'].map((h) => (
              <th key={h} className="label">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{contract.objectives.flatMap(dropRows)}</tbody>
      </table>
    </Group>
  )

  return (
    <aside ref={drawerRef} className="drawer panel" role="dialog" tabIndex={-1} aria-label={`Contract ${contract.title}`}>
      <header className="drawer-head">
        <div>
          <h2>CONTRACT</h2>
        </div>
        <button type="button" className="touch-target" aria-label="Close" onClick={onClose}>
          ✕
        </button>
      </header>

      <div className="drawer-body">
        {(contract.notes ?? []).map((note) => (
          <p key={note} className="label amber">
            {note}
          </p>
        ))}
        {contractGroup}
        {readGroup}
        {pickGroup}
        {dropGroup}
        <ImpactPreview preview={pv} locations={locationById} />
        {error && (
          <p role="alert" className="red">
            {error}
          </p>
        )}
        {contract.status === 'active' && (
          <section className="drawer-abandon" aria-label="End contract">
            {confirmAbandon ? (
              <div role="group" aria-label="Abandon contract" className="drawer-abandon-ask">
                <p>{`ABANDON "${contract.title}"? IT LEAVES THE ROUTE AND THE HOLD PLAN AND STAYS IN FINISHED.`}</p>
                {aboardScu > 0 && <p className="amber">{`${aboardScu} SCU OF IT IS ABOARD — UNLOAD IT IN GAME.`}</p>}
                <div className="drawer-abandon-actions">
                  <button type="button" className="abandon-btn touch-target" disabled={busy} onClick={() => void end('abandoned')}>
                    ABANDON
                  </button>
                  <button type="button" className="touch-target" disabled={busy} onClick={() => setConfirmAbandon(false)}>
                    CANCEL
                  </button>
                </div>
              </div>
            ) : confirmComplete ? (
              <div role="group" aria-label="Complete contract" className="drawer-abandon-ask drawer-complete-ask">
                <p>COMPLETE THIS CONTRACT?</p>
                {completion.aboard > 0 && <p className="mono">{`${completion.aboard} SCU STILL ABOARD → DELIVERED`}</p>}
                {completion.notPickedUp > 0 && <p className="mono amber">{`${completion.notPickedUp} SCU NOT PICKED UP`}</p>}
                <p className="mono">{completion.reward === null ? 'REWARD UNKNOWN' : `+${auecText(completion.reward)} aUEC TO THIS RUN`}</p>
                <div className="drawer-abandon-actions">
                  <button ref={completeCancel} type="button" className="touch-target" disabled={busy} onClick={() => setConfirmComplete(false)}>
                    CANCEL
                  </button>
                  <button type="button" className="primary touch-target" disabled={busy} onClick={() => void end('completed')}>
                    COMPLETE
                  </button>
                </div>
              </div>
            ) : (
              <div className="drawer-end-row">
                <button type="button" className="abandon-btn touch-target" disabled={busy} onClick={() => setConfirmAbandon(true)}>
                  ABANDON CONTRACT
                </button>
                <button type="button" className="primary touch-target" disabled={busy} onClick={() => setConfirmComplete(true)}>
                  COMPLETE CONTRACT
                </button>
              </div>
            )}
          </section>
        )}
      </div>

      <footer className="drawer-foot">
        <button type="button" className="primary touch-target" disabled={busy || invalid || commands.length === 0} onClick={() => void apply()}>
          APPLY &amp; RECALCULATE
        </button>
        <button
          type="button"
          className="touch-target"
          disabled={busy || commands.length === 0}
          onClick={() => {
            setDrafts(initialDrafts(contract))
            setFields(emptyFields())
            setPicking(null)
            setChoosing(false)
            setError(null)
          }}
        >
          DISCARD CHANGES
        </button>
      </footer>
    </aside>
  )
}
