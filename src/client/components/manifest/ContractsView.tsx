import { useRef, useState } from 'react'
import { selectOnFocusProps } from '../selectOnFocus'
import { overTotalMessage } from './contractDetailModel'
import { locationColorVar } from '../locationColors'
import { type ContractCardModel, type DropRowModel, type LegRowModel } from './manifestModel'
import { auecText } from './runsModel'

export interface ContractsViewProps {
  cards: ContractCardModel[]
  /** opens the contract detail panel */
  onEdit: (contractId: string) => void
  /** sends the new amount of one pickup; resolves to the rejection text, or null when accepted */
  onSetLegScu: (objectiveId: string, legId: string, scu: number) => Promise<string | null>
}

const placeName = (name: string | null): string => name ?? 'NO LOCATION'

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

function PickupRow({ row, onSetLegScu }: { row: LegRowModel; onSetLegScu: ContractsViewProps['onSetLegScu'] }): React.JSX.Element {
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

function DropRow({ row }: { row: DropRowModel }): React.JSX.Element {
  return (
    <div role="row" className="contract-row" aria-label={`Drop-off ${placeName(row.name)}`}>
      <div role="cell" className="cr-place">
        <PlaceName name={row.name} locationId={row.destination} unmatched={row.unmatched} />
      </div>
      <div role="cell" className="cr-commodity ellipsis" title={row.commodity}>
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

function Card({ card, onEdit, onSetLegScu }: { card: ContractCardModel } & Omit<ContractsViewProps, 'cards'>): React.JSX.Element {
  const { contract, status } = card
  return (
    <article className="contract-card" role="group" aria-label={`${contract.title} · ${status.text}`}>
      <header className="card-head">
        <h2 className="mono">{contract.title}</h2>
        {contract.reward !== null && <span className="mono">{auecText(contract.reward)} aUEC</span>}
        <span className={`status ${status.cls}`}>{status.text}</span>
        <button type="button" className="touch-target" onClick={() => onEdit(contract.id)}>
          EDIT
        </button>
      </header>
      <div role="table" className="contract-grid" aria-label={`${contract.title} pickups and drop-offs`}>
        {card.pickups.length > 0 && (
          <>
            <div className="contract-section pick-mark label">↑ PICK</div>
            {card.pickups.map((p) => (
              <PickupRow key={p.legId} row={p} onSetLegScu={onSetLegScu} />
            ))}
          </>
        )}
        {card.dropoffs.length > 0 && (
          <>
            <div className="contract-section drop-mark label">↓ DROP</div>
            {card.dropoffs.map((d) => (
              <DropRow key={d.objectiveId} row={d} />
            ))}
          </>
        )}
      </div>
    </article>
  )
}

/** One card per active contract: header, then a row per pickup and per drop-off. */
export function ContractsView({ cards, onEdit, onSetLegScu }: ContractsViewProps): React.JSX.Element {
  return (
    <div className="contract-cards">
      {cards.map((c) => (
        <Card key={c.contract.id} card={c} onEdit={onEdit} onSetLegScu={onSetLegScu} />
      ))}
    </div>
  )
}
