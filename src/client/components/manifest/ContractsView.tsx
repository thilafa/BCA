import { useRef, useState } from 'react'
import { selectOnFocusProps } from '../selectOnFocus'
import { overTotalMessage } from './contractDetailModel'
import { destinationColor, type ContractCardModel, type DropRowModel, type LegRowModel } from './manifestModel'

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

export function DestinationName({ name, destination, unmatched }: { name: string | null; destination: string | null; unmatched: boolean }): React.JSX.Element {
  if (unmatched || destination === null) return <span className="mono amber">{name ?? 'UNMATCHED'}</span>
  return (
    <span className="dest-text" style={{ '--tag': `var(--dest-${destinationColor(destination)})` } as React.CSSProperties}>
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
      <tr aria-label={`Pickup ${label}`}>
        <td className={row.unmatched ? 'amber' : ''}>
          {row.name}
          {row.unmatched && <span className="status unmatched amber">UNMATCHED</span>}
        </td>
        <td>{row.commodity}</td>
        <td>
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
        </td>
        <td className="mono">COLLECTED {row.collected}</td>
      </tr>
      {error && (
        <tr>
          <td colSpan={4}>
            <p className="red" role="alert">
              {error}
            </p>
          </td>
        </tr>
      )}
    </>
  )
}

function DropRow({ row }: { row: DropRowModel }): React.JSX.Element {
  return (
    <tr aria-label={`Drop-off ${placeName(row.name)}`}>
      <td>
        <DestinationName name={row.name} destination={row.destination} unmatched={row.unmatched} />
      </td>
      <td>{row.commodity}</td>
      <td className="mono">
        <b>{row.scu}</b>
        <span className="unit"> SCU</span>
      </td>
      <td className="mono">DELIVERED {row.delivered}</td>
    </tr>
  )
}

function Card({ card, onEdit, onSetLegScu }: { card: ContractCardModel } & Omit<ContractsViewProps, 'cards'>): React.JSX.Element {
  const { contract, status } = card
  return (
    <article className={`contract-card ${card.compact ? 'compact' : ''}`.trim()} role="group" aria-label={`${contract.title} · ${status.text}`}>
      <header className="card-head">
        <h2 className="mono">{contract.title}</h2>
        {contract.reward !== null && <span className="mono">{contract.reward} aUEC</span>}
        <span className={`status ${status.cls}`}>{status.text}</span>
        <button type="button" className="touch-target" onClick={() => onEdit(contract.id)}>
          EDIT
        </button>
      </header>
      {card.pickups.length > 0 && (
        <>
          {!card.compact && <h3 className="label">PICKUPS</h3>}
          <table className="card-table">
            <tbody>
              {card.pickups.map((p) => (
                <PickupRow key={p.legId} row={p} onSetLegScu={onSetLegScu} />
              ))}
            </tbody>
          </table>
        </>
      )}
      {card.dropoffs.length > 0 && (
        <>
          {!card.compact && <h3 className="label">DROP-OFFS</h3>}
          <table className="card-table">
            <tbody>
              {card.dropoffs.map((d) => (
                <DropRow key={d.objectiveId} row={d} />
              ))}
            </tbody>
          </table>
        </>
      )}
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
