import { useState } from 'react'
import { planFreight, type FreightBlock, type FreightChoices, type FreightPlan } from '@core/reader/freight/apply'
import { FREIGHT_BOX_SIZES, type FreightTileRead } from '@core/reader/freight/types'
import type { ReadResult } from '@core/reader/types'
import { useBca } from '../BcaProvider'
import { messageOf } from './manifest/manifestModel'
import { ENGINE_LABELS } from './readModel'
import { Stepper } from './Stepper'

/** What a row's blocks say in the review (those that need the owner). */
const BLOCK_TEXT: Partial<Record<FreightBlock, string>> = {
  unmatched: 'NO ACTIVE CONTRACT HAS THIS TITLE — CHOOSE ONE',
  ambiguous: 'SEVERAL CONTRACTS HAVE THIS TITLE — CHOOSE ONE',
  'no-leg': 'NOTHING LEFT TO COLLECT FOR THIS CONTRACT',
  'leg-ambiguous': 'WHICH PICKUP IS THIS?',
  over: 'MORE THAN THE OBJECTIVE ALLOWS',
  nothing: 'NOTHING TO RECORD',
  uncertain: 'CHECK THE AMBER SIZES AND COUNTS'
}

export interface FreightBannerProps {
  read: ReadResult
  onReview: () => void
  onDismiss: () => void
}

/** A freight terminal read that was not applied on its own: what it found, and REVIEW. */
export function FreightBanner({ read, onReview, onDismiss }: FreightBannerProps): React.JSX.Element {
  const { state, plan } = useBca()
  const freight = planOf(read, state, plan, {})
  const contracts = freight?.rows.length ?? 0
  return (
    <div className="banner read-banner" role="status" aria-label="Freight read">
      <span>
        FREIGHT READ · {ENGINE_LABELS[read.engine]} · {(read.ms / 1000).toFixed(1)} s · <b>{contracts === 1 ? '1 CONTRACT' : `${contracts} CONTRACTS`}</b>
        {freight && freight.totals.mismatches.length > 0 && <small className="read-chain mono amber">{freight.totals.mismatches.join('; ')}</small>}
        {read.error && <small className="read-chain mono amber">{read.error}</small>}
      </span>
      <button type="button" className="touch-target primary" onClick={onReview}>
        REVIEW
      </button>
      <button type="button" className="touch-target" onClick={onDismiss}>
        DISMISS
      </button>
    </div>
  )
}

const planOf = (read: ReadResult, state: ReturnType<typeof useBca>['state'], plan: ReturnType<typeof useBca>['plan'], choices: FreightChoices): FreightPlan | null =>
  read.freight && state ? planFreight(read, state, plan, choices) : null

export interface FreightReviewProps {
  read: ReadResult
  onClose: () => void
}

/**
 * Reviews a freight terminal read (Polish 2 §4.5): per contract on the terminal, the contract (chosen when the
 * header fits several or none), the pickup leg (chosen when ambiguous), the tiles with their counts and sizes
 * (amber when unsure; tapping a tile sets its size and teaches it) and the amount. CONFIRM records each amount as
 * SCU HERE? CONFIRM would, in one batch (one UNDO).
 */
export function FreightReview({ read, onClose }: FreightReviewProps): React.JSX.Element | null {
  const { state, plan, locations, sendBatch, teachFreight } = useBca()
  const [choices, setChoices] = useState<FreightChoices>({})
  const [open, setOpen] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const freight = planOf(read, state, plan, choices)
  if (!freight || !read.freight || !state) return null

  const placeName = (id: string | null): string => (id === null ? 'UNKNOWN PLACE' : (locations.find((l) => l.id === id)?.name ?? id))
  const set = <K extends keyof FreightChoices>(key: K, value: NonNullable<FreightChoices[K]>): void => setChoices((c) => ({ ...c, [key]: { ...c[key], ...value } }))
  const chooseSize = (tile: FreightTileRead, size: number): void => {
    set('sizes', { [tile.index]: size })
    setOpen(null)
    teachFreight(read.id, tile.index, size).catch((e: unknown) => setError(messageOf(e)))
  }
  const confirm = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const r = await sendBatch(freight.commands, read.id)
      if (r.ok) onClose()
      else setError(r.error ?? 'The server rejected the amounts')
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }
  const active = Object.values(state.contracts).filter((c) => c.status === 'active')

  return (
    <aside className="drawer panel" role="dialog" aria-label="Freight review">
      <header className="drawer-head">
        <div>
          <h2>FREIGHT READ</h2>
          <p className="label">WHAT WAS LOADED HERE, PER CONTRACT</p>
        </div>
        <button type="button" className="touch-target" aria-label="Close" onClick={onClose}>
          ✕
        </button>
      </header>
      <div className="drawer-body">
        {freight.totals.mismatches.map((m) => (
          <p key={m} className="amber" role="status">
            {m}
          </p>
        ))}
        {freight.rows.map((row) => {
          const share = freight.totals.shares.find((s) => s.key === row.key)!
          const tiles = share.groups.flatMap((g) => read.freight!.groups[g]!.tiles)
          const pickFrom = row.candidates.length > 0 ? row.candidates : active.map((c) => c.id)
          return (
            <section key={row.key} className="panel" aria-label={row.title ?? 'Unknown contract'}>
              <h3 className="label">{row.title ?? 'UNKNOWN CONTRACT'}</h3>
              {(row.blocks.includes('unmatched') || row.blocks.includes('ambiguous') || share.groups.some((g) => choices.contracts?.[g] !== undefined)) && (
                <div role="group" aria-label="Choose the contract">
                  {pickFrom.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className="touch-target"
                      aria-pressed={row.contractId === id}
                      onClick={() => set('contracts', Object.fromEntries(share.groups.map((g) => [g, id])))}
                    >
                      {state.contracts[id]?.title ?? id}
                    </button>
                  ))}
                </div>
              )}
              {row.legOptions.length > 0 && (
                <div role="group" aria-label="Choose the pickup">
                  {row.legOptions.map((l) => (
                    <button key={l.legId} type="button" className="touch-target" aria-pressed={row.leg?.legId === l.legId} onClick={() => set('legs', { [l.contractId]: l.legId })}>
                      {l.commodity} · {placeName(l.location)}
                    </button>
                  ))}
                </div>
              )}
              <div className="freight-tiles">
                {tiles.map((t) => {
                  const size = choices.sizes?.[t.index] ?? freight.totals.solved[t.index]?.size ?? t.size
                  const count = choices.counts?.[t.index] ?? freight.totals.solved[t.index]?.count ?? t.count
                  const unsure = choices.sizes?.[t.index] === undefined && !(t.confident && t.size !== null)
                  return (
                    <div key={t.index} className="freight-tile">
                      <button
                        type="button"
                        className={`touch-target${unsure || count === null || t.countUncertain ? ' amber' : ''}`}
                        aria-label={`Tile ${t.index + 1}`}
                        onClick={() => setOpen((o) => (o === t.index ? null : t.index))}
                      >
                        X{count ?? '?'} · {size ?? '?'} SCU
                      </button>
                      {(t.count === null || t.countUncertain) && (
                        <Stepper value={count ?? 1} min={1} max={999} step={1} label={`Count of tile ${t.index + 1}`} onCommit={(n) => set('counts', { [t.index]: n })} />
                      )}
                      {open === t.index && (
                        <div role="group" aria-label={`Box size of tile ${t.index + 1}`}>
                          {FREIGHT_BOX_SIZES.map((s) => (
                            <button key={s} type="button" className="touch-target" aria-pressed={size === s} onClick={() => chooseSize(t, s)}>
                              {s}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
              <p className={`mono${row.uncertain ? ' amber' : ''}`} data-testid="freight-amount">
                {row.scu ?? '?'} SCU{row.leg ? ` · ${row.leg.commodity} · ${placeName(row.leg.location)}` : ''}
                {row.was !== null && row.was !== row.scu && <small> · WAS {row.was}</small>}
              </p>
              {row.blocks.flatMap((b) => (BLOCK_TEXT[b] ? [BLOCK_TEXT[b]] : [])).map((text) => (
                <p key={text} className="label amber">
                  {text}
                </p>
              ))}
            </section>
          )
        })}
        {error && (
          <p role="alert" className="amber">
            {error}
          </p>
        )}
      </div>
      <div className="calibrate-actions">
        <button type="button" className="touch-target primary" disabled={busy || freight.commands.length === 0} onClick={() => void confirm()}>
          CONFIRM
        </button>
        <button type="button" className="touch-target" onClick={onClose}>
          CANCEL
        </button>
      </div>
    </aside>
  )
}
