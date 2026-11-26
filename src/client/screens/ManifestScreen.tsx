import { useMemo, useState } from 'react'
import { useBca } from '../BcaProvider'
import { QuickFix } from '../components/QuickFix'
import { ManifestTable } from '../components/manifest/ManifestTable'
import { HoldLoad, RunPanel } from '../components/manifest/SidePanels'
import { activeContracts, boxesByObjective, groupByDestination, holdSegments, summarize, type ObjectiveRow } from '../components/manifest/manifestModel'
import { useRecalcNotice } from '../components/manifest/useRecalcNotice'

export interface ManifestScreenProps {
  /** opens the SETTINGS screen (used by the NO SHIP SELECTED banner) */
  onOpenSettings: () => void
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export function ManifestScreen({ onOpenSettings }: ManifestScreenProps): React.JSX.Element {
  const { state, plan, locations, send, undo } = useBca()
  const { notice, dismiss, track } = useRecalcNotice(plan)
  const [editing, setEditing] = useState<string | null>(null)
  const [fix, setFix] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showWarnings, setShowWarnings] = useState(false)
  const locationById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])

  if (!state || !plan) {
    return (
      <section className="panel placeholder" aria-label="MANIFEST">
        <p className="label">WAITING FOR DATA…</p>
      </section>
    )
  }

  const contracts = activeContracts(state)
  const groups = groupByDestination(contracts, plan)
  const summary = summarize(contracts, plan)
  const load = plan.nextStop?.loadAfter ?? 0

  const commitScu = async (row: ObjectiveRow, value: number): Promise<void> => {
    setError(null)
    try {
      const r = await track(() =>
        send({ type: 'field.edit', origin: 'user', contractId: row.contract.id, objectiveId: row.objective.id, field: 'scuTotal', value })
      )
      if (r.ok) setEditing(null)
      else setError(r.error ?? 'The server rejected the change')
    } catch (e) {
      setError(messageOf(e))
    }
  }

  const doUndo = async (): Promise<void> => {
    setError(null)
    try {
      await track(async () => {
        await undo()
        return { ok: true }
      })
    } catch (e) {
      setError(messageOf(e))
    }
  }

  return (
    <div className="manifest">
      <div className="manifest-main">
        {plan.capacity === null && (
          <div className="banner red" role="alert">
            <span>NO SHIP SELECTED</span>
            <button type="button" className="touch-target" onClick={onOpenSettings}>
              OPEN SETTINGS
            </button>
          </div>
        )}
        {plan.unfittable.length > 0 && (
          <div className="banner amber" role="alert">
            <span>UNFITTABLE CARGO</span>
            <ul>
              {plan.unfittable.map((l) => (
                <li key={l.objectiveId} className="mono">
                  {l.commodity} · {l.scu} SCU
                </li>
              ))}
            </ul>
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
        {error && (
          <div className="banner amber" role="alert">
            <span>{error}</span>
            <button type="button" className="touch-target" aria-label="Dismiss error" onClick={() => setError(null)}>
              ✕
            </button>
          </div>
        )}
        {state.parseWarnings.length > 0 && (
          <div>
            <button type="button" className="chip amber touch-target" aria-expanded={showWarnings} onClick={() => setShowWarnings((v) => !v)}>
              {state.parseWarnings.length} LOG WARNINGS
            </button>
            {showWarnings && (
              <ul className="warnings mono">
                {state.parseWarnings.map((w) => (
                  <li key={`${w.at}:${w.line}`}>{w.line}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {groups.length === 0 && <p className="label">NO ACTIVE CONTRACTS · ADD ONE WITH + CONTRACT</p>}
        <ManifestTable
          groups={groups}
          state={state}
          locations={locationById}
          boxes={boxesByObjective(plan)}
          editing={editing}
          onEditScu={setEditing}
          onCommitScu={(row, v) => void commitScu(row, v)}
          onOpenFix={setFix}
        />
      </div>

      <aside className="manifest-side">
        {plan.capacity !== null && <HoldLoad load={load} capacity={plan.capacity} segments={holdSegments(state, plan)} locations={locationById} />}
        <RunPanel summary={summary} />
      </aside>

      <footer className="bottom-bar">
        <button type="button" className="primary touch-target" onClick={() => setFix('new')}>
          + CONTRACT
        </button>
        <button type="button" className="touch-target" onClick={() => void doUndo()}>
          UNDO
        </button>
      </footer>

      {fix && <QuickFix contractId={fix} track={track} onClose={() => setFix(null)} />}
    </div>
  )
}
