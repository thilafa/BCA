import { useEffect, useRef, useState } from 'react'
import type { Location } from '@core/data/reference'
import type { LogHint } from '@core/log/stopConfirm'
import type { PlanStop } from '@core/plan/buildPlan'
import { ConfirmMaxBox } from '../ConfirmMaxBox'
import { ElevatorBadge } from '../ElevatorBadge'
import { stopColor } from '../manifest/manifestModel'
import type { QtEstimate } from '@core/plan/qt'
import { LogHintLines } from './LogHintLines'
import { QtTime } from './QtTime'
import { stopSides, type StopSide } from './routeModel'

export interface StopListProps {
  stops: PlanStop[]
  locationById: Map<string, Location>
  /** the index of the next stop, highlighted */
  nextIndex: number
  onReorder: (from: number, to: number) => void
  onToggleElevator: (locationId: string, has: boolean) => void
  /** with `onOpenContract`, each stop card links its contracts: one opens the contract detail panel, several open a chooser */
  contractTitle?: (contractId: string) => string
  onOpenContract?: (contractId: string) => void
  /** the stop selected with the map (highlighted, scrolled into view) */
  selectedIndex?: number | null
  /** a tap on a stop card outside its buttons selects the stop (the map shows it) */
  onSelect?: (index: number) => void
  /** 1-based plan positions of the stops the map cannot place: their cards say so */
  unplaced?: number[]
  /** the next stop's GAME LOG lines, shown on its card (Polish 2 §1) */
  logHints?: LogHint[]
  onConfirmHint?: (hint: LogHint) => void
  /** a confirm is on its way: the lines wait */
  busy?: boolean
  /** each stop's estimated quantum travel time from the stop before it (the first from the START), by index (Polish 3) */
  qt?: (QtEstimate | null)[]
  /** reader asks §3: whether a contract picked up at a stop still asks CONFIRM MAX BOX there (its card shows the panel) */
  needsMaxBox?: (contractId: string) => boolean
}

export function StopList({
  stops,
  locationById,
  nextIndex,
  onReorder,
  onToggleElevator,
  contractTitle,
  onOpenContract,
  selectedIndex = null,
  onSelect,
  unplaced = [],
  logHints = [],
  onConfirmHint,
  busy = false,
  qt = [],
  needsMaxBox
}: StopListProps): React.JSX.Element {
  const listRef = useRef<HTMLOListElement>(null)
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null)
  // the stop whose contract chooser is open (a card serving several contracts links them as "N CONTRACTS ›")
  const [chooser, setChooser] = useState<string | null>(null)
  // a stop selected on the map comes into view in the list
  useEffect(() => {
    if (selectedIndex !== null) cards()[selectedIndex]?.scrollIntoView?.({ block: 'nearest' })
  }, [selectedIndex])

  /** the stop cards, without the system dividers between them */
  function cards(): Element[] {
    return Array.from(listRef.current?.children ?? []).filter((c) => c.classList.contains('stop-card'))
  }

  /** index of the card the pointer is over, by vertical position */
  const indexAt = (clientY: number): number => {
    const all = cards()
    let found = all.length - 1
    for (let i = 0; i < all.length; i++) {
      const r = all[i]!.getBoundingClientRect()
      if (clientY < r.top + r.height / 2) {
        found = i
        break
      }
    }
    return Math.max(0, found)
  }

  const titleOf = (id: string): string => contractTitle?.(id) ?? id

  return (
    <ol className="stop-list" ref={listRef}>
      {stops.flatMap((s, i) => {
        // the route leaves one system for another here: say where it jumps to
        const system = locationById.get(s.locationId)?.system ?? null
        const before = system !== null && i > 0 ? stops.slice(0, i).reduceRight<string | null>((found, p) => found ?? locationById.get(p.locationId)?.system ?? null, null) : null
        const name = locationById.get(s.locationId)?.name ?? s.locationId
        const sides = stopSides(s)
        // with onOpenContract the card links its contracts: one by its title, several through the chooser
        const contractIds = onOpenContract ? [...new Set([...s.picks, ...s.drops].map((l) => l.contractId))] : []
        const key = `${i}-${s.locationId}`
        const open = chooser === key && contractIds.length > 1
        const unplacedHere = unplaced.includes(i + 1)
        // CONFIRM MAX BOX: each contract picked up here without a max box size, with its planned boxes here
        const maxBoxAsks = needsMaxBox ? [...new Set(s.picks.map((l) => l.contractId))].filter((id) => needsMaxBox(id)) : []
        const classes = [
          'stop-card',
          i === nextIndex ? 'next' : '',
          i === selectedIndex ? 'selected' : '',
          drag?.from === i ? 'dragging' : '',
          drag && drag.over === i && drag.from !== i ? 'drop-target' : ''
        ]
        const divider =
          system !== null && before !== null && before !== system ? (
            <li key={`jump-${i}`} className="stop-divider mono" role="separator">
              — JUMP TO {system.toUpperCase()} —
            </li>
          ) : null
        const card = (
          <li
            key={key}
            className={classes.filter(Boolean).join(' ')}
            style={{ ['--tag' as string]: stopColor(s) }}
            aria-current={i === selectedIndex ? 'true' : undefined}
            onClick={(e) => {
              // the card's own controls (move, drag, elevator, contracts) do their own thing
              if (onSelect && !(e.target as Element).closest('button, .elevator-wrap, .max-box-panel')) onSelect(i)
            }}
          >
            {/* the large number is the drag handle */}
            <button
              type="button"
              className="stop-number touch-target mono"
              aria-label={`Drag stop ${i + 1} to reorder`}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture?.(e.pointerId)
                setDrag({ from: i, over: i })
              }}
              onPointerMove={(e) => {
                if (drag) setDrag({ from: drag.from, over: indexAt(e.clientY) })
              }}
              onPointerUp={(e) => {
                if (drag) {
                  const to = indexAt(e.clientY)
                  if (to !== drag.from) onReorder(drag.from, to)
                }
                setDrag(null)
              }}
              onPointerCancel={() => setDrag(null)}
              onLostPointerCapture={() => setDrag(null)}
            >
              {i + 1}
            </button>
            <div className="stop-body">
              <div className="stop-title">
                {/* the compact card ellipsizes the name: the full text stays at hand */}
                {/* with a map to show it on, the name is the card's keyboard way to select the stop (the card's own
                    click is pointer-only, and a button around the whole card would hold its other buttons) */}
                {onSelect ? (
                  <button type="button" className="stop-name" title={name} onClick={() => onSelect(i)}>
                    {name}
                  </button>
                ) : (
                  <span className="stop-name" title={name}>
                    {name}
                  </span>
                )}
                <ElevatorBadge has={s.hasElevator} compact onToggle={() => onToggleElevator(s.locationId, s.hasElevator)} />
              </div>
              <div className="stop-sides mono">
                <StopSideBlock kind="pick" side={sides.pick} />
                <StopSideBlock kind="drop" side={sides.drop} />
              </div>
              {qt[i] && (
                <div className="stop-leg mono">
                  {s.legGm.toFixed(1)} Gm · <QtTime est={qt[i]} />
                </div>
              )}
              {(contractIds.length > 0 || s.mayNotFit || unplacedHere) && (
                <div className="stop-links mono">
                  {contractIds.length === 1 && (
                    <button
                      type="button"
                      className="stop-link"
                      title={titleOf(contractIds[0]!)}
                      aria-label={`Open contract ${titleOf(contractIds[0]!)}`}
                      onClick={() => onOpenContract?.(contractIds[0]!)}
                    >
                      <span className="stop-link-text">{titleOf(contractIds[0]!)}</span>
                    </button>
                  )}
                  {contractIds.length > 1 && (
                    <button
                      type="button"
                      className="stop-link stop-more"
                      aria-label={`Show ${contractIds.length} contracts`}
                      aria-expanded={open}
                      onClick={() => setChooser(open ? null : key)}
                    >
                      <span className="stop-link-text">{contractIds.length} CONTRACTS ›</span>
                    </button>
                  )}
                  {s.mayNotFit && <span className="chip amber">MAY NOT FIT</span>}
                  {unplacedHere && <span className="stop-note">NO MAP POSITION</span>}
                </div>
              )}
              {maxBoxAsks.map((id) => (
                <ConfirmMaxBox
                  key={id}
                  contractId={id}
                  title={titleOf(id)}
                  estimate={s.picks.filter((l) => l.contractId === id)}
                  variant="panel"
                />
              ))}
              {i === nextIndex && onConfirmHint && <LogHintLines hints={logHints} busy={busy} onConfirm={onConfirmHint} />}
              {/* the chooser: one chip per contract */}
              {open && (
                <div className="stop-contracts">
                  {contractIds.map((id) => (
                    <button key={id} type="button" className="chip ellipsis touch-target mono" title={titleOf(id)} aria-label={`Open contract ${titleOf(id)}`} onClick={() => onOpenContract?.(id)}>
                      {titleOf(id)}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="stop-move">
              <button type="button" className="touch-target" aria-label={`Move stop ${i + 1} up`} disabled={i === 0} onClick={() => onReorder(i, i - 1)}>
                ▲
              </button>
              <button type="button" className="touch-target" aria-label={`Move stop ${i + 1} down`} disabled={i === stops.length - 1} onClick={() => onReorder(i, i + 1)}>
                ▼
              </button>
            </div>
          </li>
        )
        return divider ? [divider, card] : [card]
      })}
    </ol>
  )
}

/** one of the card's PICK | DROP blocks: the label (· EST when the amount is uncertain), the SCU, the boxes; a muted — when nothing moves */
function StopSideBlock({ kind, side }: { kind: 'pick' | 'drop'; side: StopSide | null }): React.JSX.Element {
  const label = kind === 'pick' ? 'PICK' : 'DROP'
  return (
    <div className={`stop-side ${kind}`} title={side ? `${label} ${side.scu} SCU · ${side.boxes} BOX${side.estimated ? ' · ESTIMATED' : ''}` : `NOTHING TO ${label}`}>
      {/* an estimate shows on the label line, "PICK · EST": the box line stays short */}
      <span className="side-label">
        {label}
        {side?.estimated && (
          <>
            {' · '}
            <span className="side-est amber">EST</span>
          </>
        )}
      </span>
      <span className={side ? 'side-scu' : 'side-scu none'}>{side ? side.scu : '—'}</span>
      {side && <span className="side-boxes">{side.boxes} BOX</span>}
    </div>
  )
}
