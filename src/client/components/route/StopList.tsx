import { useEffect, useRef, useState } from 'react'
import type { Location } from '@core/data/reference'
import type { PlanStop } from '@core/plan/buildPlan'
import { ElevatorBadge } from '../ElevatorBadge'
import { stopColor } from '../manifest/manifestModel'
import { loadText, ranged, sumScu } from './routeModel'

export interface StopListProps {
  stops: PlanStop[]
  capacity: number | null
  locationById: Map<string, Location>
  /** the index of the next stop, highlighted */
  nextIndex: number
  onReorder: (from: number, to: number) => void
  onToggleElevator: (locationId: string, has: boolean) => void
  /** with `onOpenContract`, each stop card lists its contracts as buttons that open the contract detail panel */
  contractTitle?: (contractId: string) => string
  onOpenContract?: (contractId: string) => void
  /** the stop selected with the map (highlighted, scrolled into view) */
  selectedIndex?: number | null
  /** a tap on a stop card outside its buttons selects the stop (the map shows it) */
  onSelect?: (index: number) => void
  /** 1-based plan positions of the stops the map cannot place: their cards say so */
  unplaced?: number[]
}

export function StopList({ stops, capacity, locationById, nextIndex, onReorder, onToggleElevator, contractTitle, onOpenContract, selectedIndex = null, onSelect, unplaced = [] }: StopListProps): React.JSX.Element {
  const listRef = useRef<HTMLOListElement>(null)
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null)
  // the stop whose contract chips are all shown (the compact card shows the first and +N)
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

  return (
    <ol className="stop-list" ref={listRef}>
      {stops.flatMap((s, i) => {
        // the route leaves one system for another here: say where it jumps to
        const system = locationById.get(s.locationId)?.system ?? null
        const before = system !== null && i > 0 ? stops.slice(0, i).reduceRight<string | null>((found, p) => found ?? locationById.get(p.locationId)?.system ?? null, null) : null
        const name = locationById.get(s.locationId)?.name ?? s.locationId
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
            key={`${i}-${s.locationId}`}
            className={classes.filter(Boolean).join(' ')}
            style={{ ['--tag' as string]: stopColor(s) }}
            aria-current={i === selectedIndex ? 'true' : undefined}
            onClick={(e) => {
              // the card's own controls (move, drag, elevator, contracts) do their own thing
              if (onSelect && !(e.target as Element).closest('button, .elevator-wrap')) onSelect(i)
            }}
          >
            <button
              type="button"
              className="drag-handle touch-target"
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
            >
              ⠿
            </button>
            <span className="stop-number mono">{i + 1}</span>
            <div className="stop-body">
              <div className="stop-title">
                {/* the compact card ellipsizes the name: the full text stays at hand */}
                <span className="stop-name" title={name}>
                  {name}
                </span>
                <ElevatorBadge has={s.hasElevator} onToggle={() => onToggleElevator(s.locationId, s.hasElevator)} />
              </div>
              <div className="stop-meta mono">
                <span>
                  PICK {s.picks.length} · DROP {s.drops.length}
                </span>
                <span>
                  <span className={`plus ${s.picks.length === 0 ? 'zero' : ''}`.trim()}>{s.picks.length === 0 ? '0' : `+${sumScu(s.picks)}`}</span> /{' '}
                  <span className={`minus ${s.drops.length === 0 ? 'zero' : ''}`.trim()}>{s.drops.length === 0 ? '0' : `−${sumScu(s.drops)}`}</span>
                </span>
                {/* estimates involved: the load's range in amber (spec G4) */}
                <span className={ranged(s) ? 'amber' : undefined}>{`${loadText(s)} / ${capacity ?? '—'}`}</span>
                {s.mayNotFit && <span className="chip amber">MAY NOT FIT</span>}
                {unplaced.includes(i + 1) && <span className="stop-note">NO MAP POSITION</span>}
              </div>
              {onOpenContract &&
                (() => {
                  const ids = [...new Set([...s.picks, ...s.drops].map((l) => l.contractId))]
                  const key = `${i}-${s.locationId}`
                  const open = chooser === key
                  return (
                    <div className={`stop-contracts${open ? ' open' : ''}`}>
                      {ids.map((id) => {
                        const title = contractTitle?.(id) ?? id
                        return (
                          <button key={id} type="button" className="chip ellipsis touch-target mono" title={title} aria-label={`Open contract ${title}`} onClick={() => onOpenContract(id)}>
                            {title}
                          </button>
                        )
                      })}
                      {/* the compact card keeps one row: the first chip and +N, which shows them all */}
                      {ids.length > 1 && (
                        <button
                          type="button"
                          className="chip stop-more touch-target mono"
                          aria-label={`Show ${ids.length - 1} more contracts`}
                          aria-expanded={open}
                          onClick={() => setChooser(open ? null : key)}
                        >
                          {open ? '−' : `+${ids.length - 1}`}
                        </button>
                      )}
                    </div>
                  )
                })()}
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
