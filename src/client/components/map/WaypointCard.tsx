import { useState, type ReactNode } from 'react'
import type { QtEstimate } from '@core/plan/qt'
import { ElevatorBadge } from '../ElevatorBadge'
import { QtTime } from '../route/QtTime'
import type { DoneRow } from './mapCards'
import type { CardLine, WaypointCardModel } from './mapModel'
import { DoneRows } from './MapTargetCards'

export interface WaypointCardProps {
  card: WaypointCardModel
  /** the stop's contracts: OPEN CONTRACTS opens the one, or offers a chooser of several */
  contracts: { id: string; title: string }[]
  onOpenContract: (contractId: string) => void
  /** SCU HERE? for the stop's unknown pickups; given only where the Hold screen can ask (the next stop) */
  onScuHere?: () => void
  onClose: () => void
  /** the body the stop's place belongs to (MC-R15: its FOCUS and places) */
  body?: ReactNode
  /** the leg's estimated quantum travel time (Polish 3) */
  qt?: QtEstimate | null
  /** the run's done stops at this place (past stops P10), after the stop ahead; OPEN opens one in the Route list */
  done?: DoneRow[]
  onOpenDone?: (index: number) => void
}

/** `64 SCU COPPER`, or for an estimate `? SCU COPPER (EST 64)` */
const amountText = (l: CardLine): string => (l.estimated ? `? SCU ${l.commodity.toUpperCase()} (EST ${l.scu})` : `${l.scu} SCU ${l.commodity.toUpperCase()}`)

function Line({ kind, line }: { kind: 'DROP' | 'PICK'; line: CardLine }): React.JSX.Element {
  return (
    <li className={`map-card-line${line.estimated ? ' amber' : ''}`}>
      <span className="label">{kind}</span> <span className="mono">{amountText(line)}</span>
      <span className="map-card-swatch" style={{ background: line.color ?? 'var(--dest-unknown)' }} aria-hidden="true" />
    </li>
  )
}

/**
 * A stop's card on the 3D route map: STOP n · NAME with the elevator icon (nothing when there is
 * none), its DROP and PICK lines in destination colors (estimates amber), the leg, OPEN CONTRACTS and,
 * for unknown pickups, SCU HERE?.
 */
export function WaypointCard({ card, contracts, onOpenContract, onScuHere, onClose, body, qt = null, done = [], onOpenDone }: WaypointCardProps): React.JSX.Element {
  const [choosing, setChoosing] = useState(false)
  const openContracts = (): void => {
    if (contracts.length === 1) onOpenContract(contracts[0]!.id)
    else setChoosing((c) => !c)
  }
  return (
    <section className="map-card" aria-label={`STOP ${card.number}`}>
      <header className="map-card-head">
        <h3 className="map-card-title">
          STOP {card.number} · {card.title.toUpperCase()}
        </h3>
        <ElevatorBadge has={card.hasElevator} />
        <button type="button" className="map-card-close touch-target" aria-label="Close stop card" onClick={onClose}>
          ✕
        </button>
      </header>
      <ul className="map-card-lines">
        {card.drops.map((l, i) => (
          <Line key={`d${i}`} kind="DROP" line={l} />
        ))}
        {card.picks.map((l, i) => (
          <Line key={`p${i}`} kind="PICK" line={l} />
        ))}
      </ul>
      <p className="map-card-leg">
        <span className="label">LEG</span> <span className="mono">{card.legGm.toFixed(1)} Gm</span>
        {qt && <QtTime est={qt} />}
        {card.mayNotFit && <span className="chip amber">MAY NOT FIT</span>}
      </p>
      <div className="map-card-actions">
        {contracts.length > 0 && (
          <button type="button" className="primary touch-target" aria-expanded={contracts.length > 1 ? choosing : undefined} onClick={openContracts}>
            OPEN CONTRACTS
          </button>
        )}
        {onScuHere && card.unknownLegs.length > 0 && (
          <button type="button" className="touch-target" onClick={onScuHere}>
            SCU HERE?
          </button>
        )}
      </div>
      {choosing && (
        <div className="map-card-chooser" role="group" aria-label="Contracts at this stop">
          {contracts.map((c) => (
            <button key={c.id} type="button" className="chip ellipsis touch-target mono" title={c.title} aria-label={`Open contract ${c.title}`} onClick={() => onOpenContract(c.id)}>
              {c.title}
            </button>
          ))}
        </div>
      )}
      {onOpenDone && <DoneRows rows={done} onOpenDone={onOpenDone} />}
      {body}
    </section>
  )
}
