import { useEffect, useId, useRef, useState } from 'react'
import { codeOf } from '@core/model/commodityCodes'
import { CargoMark } from '../CargoMark'
import { ConfirmMaxBox } from '../ConfirmMaxBox'
import { selectOnFocusProps } from '../selectOnFocus'
import { overTotalMessage } from './contractDetailModel'
import { locationColorVar } from '../locationColors'
import { contractSummary, type ContractCardModel, type DropRowModel, type LegRowModel } from './manifestModel'
import { auecText } from './runsModel'

export interface ContractsViewProps {
  cards: ContractCardModel[]
  /** the run's cargo marks (commodityCodes): each pickup and drop-off row wears its commodity's before the name */
  codes: ReadonlyMap<string, string>
  /** opens the contract detail panel */
  onEdit: (contractId: string) => void
  /** sends the new amount of one pickup; resolves to the rejection text, or null when accepted */
  onSetLegScu: (objectiveId: string, legId: string, scu: number) => Promise<string | null>
}

const placeName = (name: string | null): string => name ?? 'NO LOCATION'

/** the contracts this device shows expanded (ids, JSON); every contract starts collapsed */
export const CONTRACTS_EXPANDED_KEY = 'bca.contractsExpanded'

/** the ids this device expanded last (localStorage can be unavailable, or hold something else) */
function loadExpanded(): Set<string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(CONTRACTS_EXPANDED_KEY) ?? '[]')
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

function saveExpanded(ids: ReadonlySet<string>): void {
  try {
    localStorage.setItem(CONTRACTS_EXPANDED_KEY, JSON.stringify([...ids]))
  } catch {
    // the choice then lasts until the screen closes
  }
}

/** The amount of a pickup: a plain number when known, an amber EST / DEDUCED badge otherwise. */
export function ScuAmount({ scu, kind }: { scu: number; kind: 'known' | 'estimated' | 'deduced' }): React.JSX.Element {
  return (
    <span className={`mono ${kind === 'known' ? '' : 'amber'}`}>
      <b>{scu}</b>
      <span className="unit"> SCU</span>
      {kind !== 'known' && <span className="est-badge amber mono">{kind === 'deduced' ? 'DEDUCED' : 'EST'}</span>}
    </span>
  )
}

/** A place's name in its location color (pickups and destinations alike); amber when it matched no location. */
export function PlaceName({ name, locationId, unmatched }: { name: string | null; locationId: string | null; unmatched: boolean }): React.JSX.Element {
  if (unmatched || locationId === null) {
    return (
      <span className="mono amber ellipsis" title={name ?? 'UNMATCHED'}>
        {name ?? 'UNMATCHED'}
      </span>
    )
  }
  return (
    <span className="dest-text ellipsis" title={name ?? undefined} style={{ '--tag': locationColorVar(locationId) } as React.CSSProperties}>
      {name}
    </span>
  )
}

function PickupRow({ row, codes, onSetLegScu }: { row: LegRowModel } & Pick<ContractsViewProps, 'codes' | 'onSetLegScu'>): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  /** a commit is in flight: Enter and then a click on SET must send one batch */
  const committing = useRef(false)
  const label = placeName(row.name)
  const open = (): void => {
    const known = row.objective.pickups.find((l) => l.id === row.legId)?.scu ?? null
    setText(known === null ? '' : String(known))
    setError(null)
    setEditing(true)
  }
  const commit = async (): Promise<void> => {
    if (text === '') return setEditing(false)
    const scu = Number(text)
    const others = row.objective.pickups.map((l) => (l.id === row.legId ? { scu } : l))
    const problem = overTotalMessage(row.objective, others)
    if (problem) return setError(problem)
    if (committing.current) return
    committing.current = true
    try {
      const rejected = await onSetLegScu(row.objective.id, row.legId, scu)
      if (rejected) setError(rejected)
      else setEditing(false)
    } finally {
      committing.current = false
    }
  }
  return (
    <>
      <div role="row" className="contract-row" aria-label={`Pickup ${label}`}>
        <div role="cell" className="cr-place">
          <PlaceName name={row.name} locationId={row.location} unmatched={row.unmatched} />
          {row.unmatched && <span className="status unmatched amber">UNMATCHED</span>}
        </div>
        <div role="cell" className="cr-commodity ellipsis" title={row.commodity}>
          <CargoMark mark={codeOf(codes, row.commodity)} commodity={row.commodity} />
          {row.commodity}
        </div>
        <div role="cell" className="cr-scu">
          {editing ? (
            <span className="inline-edit">
              <input
                className="field-input mono touch-target"
                inputMode="numeric"
                aria-label={`SCU ${label}`}
                value={text}
                autoFocus
                {...selectOnFocusProps}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void commit()
                  else if (e.key === 'Escape') setEditing(false)
                }}
                onChange={(e) => {
                  setText(e.target.value.replace(/\D/g, '').slice(0, 5))
                  setError(null)
                }}
              />
              <button type="button" className="primary touch-target" onClick={() => void commit()}>
                SET
              </button>
              <button type="button" className="touch-target" aria-label="Close editor" onClick={() => setEditing(false)}>
                ✕
              </button>
            </span>
          ) : (
            <button type="button" className="cell-btn touch-target mono" aria-label={`Edit SCU ${row.commodity} ${label}`} onClick={open}>
              <ScuAmount scu={row.scu} kind={row.kind} />
            </button>
          )}
        </div>
        <div role="cell" className="cr-progress mono">
          COLLECTED {row.collected}
        </div>
      </div>
      {error && (
        <p className="red contract-error" role="alert">
          {error}
        </p>
      )}
    </>
  )
}

function DropRow({ row, codes }: { row: DropRowModel } & Pick<ContractsViewProps, 'codes'>): React.JSX.Element {
  return (
    <div role="row" className="contract-row" aria-label={`Drop-off ${placeName(row.name)}`}>
      <div role="cell" className="cr-place">
        <PlaceName name={row.name} locationId={row.destination} unmatched={row.unmatched} />
      </div>
      <div role="cell" className="cr-commodity ellipsis" title={row.commodity}>
        <CargoMark mark={codeOf(codes, row.commodity)} commodity={row.commodity} />
        {row.commodity}
      </div>
      <div role="cell" className="cr-scu mono">
        <b>{row.scu}</b>
        <span className="unit"> SCU</span>
      </div>
      <div role="cell" className="cr-progress mono">
        DELIVERED {row.delivered}
      </div>
    </div>
  )
}

interface CardProps extends Omit<ContractsViewProps, 'cards'> {
  card: ContractCardModel
  expanded: boolean
  onToggle: () => void
}

/**
 * One contract: a header button (chevron, title, its objectives in one line, reward over the status pill) that
 * expands it to its pickups and drop-offs, with EDIT. A contract with no objectives is amber, NEEDS FIX for a pill.
 */
function Card({ card, codes, onEdit, onSetLegScu, expanded, onToggle }: CardProps): React.JSX.Element {
  const { contract, status } = card
  const bodyId = useId()
  const summary = contractSummary(contract)
  const needsFix = summary.objectives === 0
  const pill = needsFix ? { text: 'NEEDS FIX', cls: 'needs-fix amber' } : status
  return (
    <article className={`contract-card ${needsFix ? 'needs-fix' : ''}`.trim()} role="group" aria-label={`${contract.title} · ${pill.text}`}>
      <button type="button" className="card-toggle" aria-expanded={expanded} aria-controls={bodyId} onClick={onToggle}>
        <span className="card-chevron" aria-hidden="true">
          {expanded ? '▾' : '▸'}
        </span>
        <span className="card-titles">
          <span className="card-title mono ellipsis" title={contract.title}>
            {contract.title}
          </span>
          <span className={`card-sub mono ellipsis ${needsFix ? 'amber' : ''}`.trim()}>{summary.text}</span>
        </span>
        <span className="card-side">
          {contract.reward !== null && <span className="mono">{auecText(contract.reward)} aUEC</span>}
          <span className={`status ${pill.cls}`}>{pill.text}</span>
        </span>
      </button>
      {contract.status === 'active' && contract.maxBoxSize === null && (
        <ConfirmMaxBox contractId={contract.id} title={contract.title} estimate={null} variant="chip" />
      )}
      {expanded && (
        <div id={bodyId} className="card-body">
          <div className="card-actions">
            <button type="button" className="touch-target" onClick={() => onEdit(contract.id)}>
              EDIT
            </button>
          </div>
          <div role="table" className="contract-grid" aria-label={`${contract.title} pickups and drop-offs`}>
            {card.pickups.length > 0 && (
              <>
                <div className="contract-section pick-mark label">↑ PICK</div>
                {card.pickups.map((p) => (
                  <PickupRow key={p.legId} row={p} codes={codes} onSetLegScu={onSetLegScu} />
                ))}
              </>
            )}
            {card.dropoffs.length > 0 && (
              <>
                <div className="contract-section drop-mark label">↓ DROP</div>
                {card.dropoffs.map((d) => (
                  <DropRow key={d.objectiveId} row={d} codes={codes} />
                ))}
              </>
            )}
          </div>
        </div>
      )}
    </article>
  )
}

/**
 * One collapsible card per active contract, collapsed unless this device expanded it (remembered per contract id;
 * ids of contracts no longer listed are forgotten), with EXPAND ALL / COLLAPSE ALL above.
 */
export function ContractsView({ cards, codes, onEdit, onSetLegScu }: ContractsViewProps): React.JSX.Element {
  const [expanded, setExpanded] = useState<Set<string>>(loadExpanded)
  const ids = cards.map((c) => c.contract.id)
  const idsKey = JSON.stringify(ids)
  const update = (next: Set<string>): void => {
    setExpanded(next)
    saveExpanded(next)
  }
  // a contract that is no longer listed (ended, archived, removed) is forgotten
  useEffect(() => {
    const listed = new Set(ids)
    const kept = new Set([...expanded].filter((id) => listed.has(id)))
    if (kept.size !== expanded.size) update(kept)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the listed contracts change
  }, [idsKey])
  const toggle = (id: string): void => {
    const next = new Set(expanded)
    if (!next.delete(id)) next.add(id)
    update(next)
  }
  return (
    <div className="contract-cards">
      {cards.length > 0 && (
        <div className="contract-bulk" role="group" aria-label="EXPAND OR COLLAPSE CONTRACTS">
          <button type="button" className="touch-target" onClick={() => update(new Set(ids))}>
            EXPAND ALL
          </button>
          <button type="button" className="touch-target" onClick={() => update(new Set())}>
            COLLAPSE ALL
          </button>
        </div>
      )}
      {cards.map((c) => (
        <Card key={c.contract.id} card={c} codes={codes} onEdit={onEdit} onSetLegScu={onSetLegScu} expanded={expanded.has(c.contract.id)} onToggle={() => toggle(c.contract.id)} />
      ))}
    </div>
  )
}
