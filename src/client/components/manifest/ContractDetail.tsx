import { useEffect, useMemo, useState } from 'react'
import type { Command } from '@core/model/commands'
import type { Objective } from '@core/model/types'
import { isLocationPlaceholder, PLACEHOLDER_ASSUMED_NOTE, PLACEHOLDER_LOCATION } from '@core/reader/normalize'
import { useBca } from '../../BcaProvider'
import type { Track } from '../QuickFix'
import { ImpactPreview, type PreviewState } from './ImpactPreview'
import { selectOnFocusProps } from '../selectOnFocus'
import { LocationPicker } from './LocationPicker'
import { addDraftLeg, detailCommands, draftAmounts, draftTotals, emptyDraft, initialDrafts, overTotalMessage, removeDraftLeg, shownLegs, type LegDraft, type LegDrafts, type ObjectiveDraft } from './contractDetailModel'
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

/**
 * A contract's pickups and drop-offs, editable as one batch: amounts, locations, added and removed
 * pickups. Nothing is sent before APPLY & RECALCULATE. Standalone: it only needs a contract id.
 */
export function ContractDetail({ contractId, onClose, track = passThrough }: ContractDetailProps): React.JSX.Element {
  const { state, locations, send, sendBatch, preview } = useBca()
  const contract = state?.contracts[contractId] ?? null
  const [drafts, setDrafts] = useState<LegDrafts>(() => (contract ? initialDrafts(contract) : {}))
  /** the pickup whose location list is open: `objectiveId/legId` */
  const [picking, setPicking] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pv, setPv] = useState<PreviewState>({ status: 'idle' })
  /** ABANDON CONTRACT asks inline before it sends */
  const [confirmAbandon, setConfirmAbandon] = useState(false)
  const locationById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])
  const standIn = useMemo(() => locations.find((l) => l.name === PLACEHOLDER_LOCATION)?.id ?? null, [locations])
  /** the place stands in for the game's location placeholder it was read as: a small amber note */
  const assumedNote = (location: string | null, raw: string | null): React.JSX.Element | null =>
    location !== null && location === standIn && isLocationPlaceholder(raw) ? <small className="was amber mono">{PLACEHOLDER_ASSUMED_NOTE}</small> : null

  const commands: Command[] = contract && state ? detailCommands(contract, state, drafts) : []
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
      <aside className="drawer panel" role="dialog" aria-label="Contract">
        <p className="amber">This contract no longer exists.</p>
        <button type="button" className="touch-target" onClick={onClose}>
          CLOSE
        </button>
      </aside>
    )
  }

  const nameOf = (id: string | null): string | null => (id === null ? null : (locationById.get(id)?.name ?? id))
  const edit = (objectiveId: string, fn: (draft: ObjectiveDraft) => ObjectiveDraft): void =>
    setDrafts((d) => ({ ...d, [objectiveId]: fn(d[objectiveId] ?? emptyDraft()) }))
  /** changes one pickup of the draft */
  const editLeg = (objectiveId: string, legId: string, patch: Partial<LegDraft>): void =>
    edit(objectiveId, (d) => ({ ...d, legs: d.legs.map((x) => (x.id === legId ? { ...x, ...patch } : x)) }))
  const legsOf = (o: Objective): LegDraft[] => shownLegs(contract, o.id, drafts[o.id] ?? emptyDraft(), state.collected)
  const problems = contract.objectives.map((o) => overTotalMessage(o, legsOf(o)))
  const invalid = problems.some((p) => p !== null)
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
   * match it later; it leaves the route and the hold plan and stays in FINISHED.
   */
  const abandon = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const result = await track(() => send({ type: 'contract.ended', origin: 'user', id: contract.id, status: 'abandoned' }))
      if (!result.ok) setError(result.error ?? 'The server rejected the change')
      else onClose()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }
  const aboardScu = contract.objectives.reduce((sum, o) => sum + (state.aboard[o.id] ?? 0), 0)

  const pickups = (o: Objective, oi: number): React.JSX.Element => {
    const legs = legsOf(o)
    const amounts = draftAmounts(o, legs)
    const totals = draftTotals(o, legs, state)
    return (
      <section key={o.id} className="detail-objective" aria-label={`Pickups ${o.commodity} ${oi + 1}`}>
        <h3 className="label">
          PICKUPS{several ? ` · ${o.commodity} ${o.scuTotal} SCU` : ''}
        </h3>
        <table className="detail-table" aria-label={several ? `PICKUPS ${oi + 1}` : 'PICKUPS'}>
          <thead>
            <tr>
              {['LOCATION', 'SCU', 'COLLECTED', '', ''].map((h, i) => (
                <th key={i} className="label">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {legs.map((l, i) => {
              const tag = several ? `Pickup ${i + 1} · ${oi + 1}` : `Pickup ${i + 1}`
              const amount = amounts[i]!
              const collected = state.collected[l.id] ?? 0
              const key = `${o.id}/${l.id}`
              return [
                <tr key={l.id} aria-label={tag}>
                  <td>
                    <button type="button" className={`cell-btn touch-target ${l.location === null ? 'amber' : ''}`} aria-label={`${tag} location`} aria-expanded={picking === key} onClick={() => setPicking(picking === key ? null : key)}>
                      {nameOf(l.location) ?? (l.rawLocation ? `'${l.rawLocation}'` : 'NO LOCATION')}
                    </button>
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
                          const digits = e.target.value.replace(/\D/g, '').slice(0, 5)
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
                      aria-label={`Remove pickup ${i + 1}`}
                      disabled={collected > 0 || legs.length === 1}
                      onClick={() => edit(o.id, (d) => removeDraftLeg(d, l.id))}
                    >
                      ✕
                    </button>
                  </td>
                </tr>,
                picking === key && (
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
                )
              ]
            })}
          </tbody>
        </table>
        <button type="button" className="touch-target" onClick={() => edit(o.id, addDraftLeg)}>
          + PICKUP
        </button>
        {problems[oi] && (
          <p role="alert" className="red">
            {problems[oi]}
          </p>
        )}
        <p className="detail-totals mono" role="group" aria-label={`TOTALS ${o.commodity} ${nameOf(o.destination) ?? '?'}`}>
          TOTAL {o.scuTotal} SCU · KNOWN {totals.known}
          {totals.estimated > 0 && <span className="amber"> · ESTIMATED {totals.estimated}</span>} · COLLECTED {totals.collected} · DELIVERED {totals.delivered}
        </p>
      </section>
    )
  }

  return (
    <aside className="drawer panel" role="dialog" aria-label={`Contract ${contract.title}`}>
      <header className="drawer-head">
        <div>
          <h2>CONTRACT</h2>
          <p className="label mono">{contract.title}</p>
          {contract.reward === null ? (
            <strong className="mono value-missing" aria-label="NOT KNOWN">—</strong>
          ) : (
            <strong className="mono">{`${auecText(contract.reward)} aUEC`}</strong>
          )}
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
        {contract.objectives.map(pickups)}
        <section aria-label="Drop-offs">
          <h3 className="label">DROP-OFFS</h3>
          <table className="detail-table" aria-label="DROP-OFFS">
            <thead>
              <tr>
                {['DESTINATION', 'SCU', 'DELIVERED'].map((h) => (
                  <th key={h} className="label">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {contract.objectives.map((o) => (
                <tr key={o.id}>
                  <td style={o.destination ? { color: locationColorVar(o.destination) } : undefined} className={o.destination ? '' : 'amber'}>
                    {nameOf(o.destination) ?? o.rawDestination ?? 'NO DESTINATION'}
                    {assumedNote(o.destination, o.rawDestination)}
                  </td>
                  <td className="mono">{o.scuTotal}</td>
                  <td className="mono">{state.delivered[o.id] ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <ImpactPreview preview={pv} locations={locationById} />
        {error && (
          <p role="alert" className="red">
            {error}
          </p>
        )}
        {contract.status === 'active' && (
          <section className="drawer-abandon" aria-label="Abandon">
            {confirmAbandon ? (
              <div role="group" aria-label="Abandon contract" className="drawer-abandon-ask">
                <p>{`ABANDON "${contract.title}"? IT LEAVES THE ROUTE AND THE HOLD PLAN AND STAYS IN FINISHED.`}</p>
                {aboardScu > 0 && <p className="amber">{`${aboardScu} SCU OF IT IS ABOARD — UNLOAD IT IN GAME.`}</p>}
                <div className="drawer-abandon-actions">
                  <button type="button" className="abandon-btn touch-target" disabled={busy} onClick={() => void abandon()}>
                    ABANDON
                  </button>
                  <button type="button" className="touch-target" disabled={busy} onClick={() => setConfirmAbandon(false)}>
                    CANCEL
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" className="abandon-btn touch-target" disabled={busy} onClick={() => setConfirmAbandon(true)}>
                ABANDON CONTRACT
              </button>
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
            setPicking(null)
            setError(null)
          }}
        >
          DISCARD CHANGES
        </button>
      </footer>
    </aside>
  )
}
