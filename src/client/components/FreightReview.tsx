import { useMemo, useState } from 'react'
import { planFreight, SKIP_CONTRACT, type FreightBlock, type FreightChoices, type FreightPlan, type FreightRow } from '@core/reader/freight/apply'
import { FREIGHT_BOX_SIZES, type FreightTileRead } from '@core/reader/freight/types'
import type { ReadResult } from '@core/reader/types'
import { useBca } from '../BcaProvider'
import { useEscClose } from '../nav/escClaim'
import { useDrawerFocus } from '../nav/modalFocus'
import { messageOf } from './manifest/manifestModel'
import { queueCount, ReadQueueNav, type ReadQueuePosition } from './ReadBanner'
import { ENGINE_LABELS } from './readModel'
import { Stepper } from './Stepper'

/** What a row's blocks say in the review (those that need the owner; the others carry their own notes). */
const BLOCK_TEXT: Partial<Record<FreightBlock, string>> = {
  unmatched: 'NO ACTIVE CONTRACT HAS THIS TITLE — CHOOSE ONE, OR SKIP IT',
  ambiguous: 'SEVERAL CONTRACTS HAVE THIS TITLE — CHOOSE ONE',
  'no-leg': 'NOTHING LEFT TO COLLECT FOR THIS CONTRACT',
  'leg-ambiguous': 'WHICH PICKUP IS THIS?',
  over: 'MORE THAN THE OBJECTIVE ALLOWS',
  nothing: 'NOTHING TO RECORD',
  uncertain: 'CHECK THE AMBER SIZES AND COUNTS'
}

type Bca = ReturnType<typeof useBca>

const planOf = (read: ReadResult, bca: Pick<Bca, 'state' | 'plan'>, places: readonly string[], choices: FreightChoices): FreightPlan | null =>
  read.freight && bca.state ? planFreight(read, bca.state, bca.plan, places, choices) : null

export interface FreightBannerProps {
  read: ReadResult
  onReview: () => void
  onDismiss: () => void
  /** the read's place among the reads waiting for review */
  queue?: ReadQueuePosition
}

/** A freight terminal read that was not applied on its own: what it found, and REVIEW. */
export function FreightBanner({ read, onReview, onDismiss, queue }: FreightBannerProps): React.JSX.Element {
  const bca = useBca()
  const places = useMemo(() => bca.locations.map((l) => l.name), [bca.locations])
  const freight = planOf(read, bca, places, {})
  const contracts = freight?.rows.length ?? 0
  return (
    <div className="banner read-banner" role="status" aria-label="Freight read">
      <span>
        FREIGHT READ{queueCount(queue)} · {ENGINE_LABELS[read.engine]} · {(read.ms / 1000).toFixed(1)} s · <b>{contracts === 1 ? '1 CONTRACT' : `${contracts} CONTRACTS`}</b>
        {freight && freight.totals.mismatches.length > 0 && <small className="read-chain mono amber">{freight.totals.mismatches.join('; ')}</small>}
        {read.error && <small className="read-chain mono amber">{read.error}</small>}
      </span>
      <button type="button" className="touch-target primary" onClick={onReview}>
        REVIEW
      </button>
      <button type="button" className="touch-target" onClick={onDismiss}>
        DISCARD
      </button>
      <ReadQueueNav queue={queue} />
    </div>
  )
}

export interface FreightReviewProps {
  read: ReadResult
  onClose: () => void
}

/**
 * Reviews a freight terminal read (Polish 2 §4.5, fix round 1): per contract on the terminal, the contract (it can
 * always be changed, or skipped as NOT IN BCA), the pickup leg (chosen when ambiguous), the tiles with their counts
 * and sizes (amber when unsure; tapping a tile sets its size), the amount (on a mismatch the terminal's own total
 * can be taken instead) and the notes. CONFIRM records each amount as SCU HERE? CONFIRM would, in one batch (one
 * UNDO), and only then teaches the sizes the owner set. CANCEL changes and teaches nothing.
 */
export function FreightReview({ read, onClose }: FreightReviewProps): React.JSX.Element | null {
  const bca = useBca()
  const { state, locations, sendBatch, teachFreight } = bca
  const places = useMemo(() => locations.map((l) => l.name), [locations])
  const [choices, setChoices] = useState<FreightChoices>({})
  const [open, setOpen] = useState<number | null>(null)
  const [picking, setPicking] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const freight = planOf(read, bca, places, choices)
  // shown only when the read has a freight plan (below)
  useEscClose(onClose, Boolean(freight && read.freight && state))
  // the focus moves into the drawer while it shows and back to its opener after
  const drawerRef = useDrawerFocus(Boolean(freight && read.freight && state))
  if (!freight || !read.freight || !state) return null

  const placeName = (id: string | null): string => (id === null ? 'UNKNOWN PLACE' : (locations.find((l) => l.id === id)?.name ?? id))
  const set = <K extends 'contracts' | 'legs' | 'sizes' | 'counts' | 'amounts'>(key: K, value: NonNullable<FreightChoices[K]>): void =>
    setChoices((c) => ({ ...c, [key]: { ...c[key], ...value } }))
  const chooseSize = (tile: FreightTileRead, size: number): void => {
    set('sizes', { [tile.index]: size })
    setOpen(null)
  }
  const confirm = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const r = await sendBatch(freight.commands, read.id)
      if (!r.ok) {
        setError(r.error ?? 'The server rejected the amounts')
        return
      }
      // the sizes the owner set are taught only now that they were confirmed
      for (const [tile, size] of Object.entries(choices.sizes ?? {})) {
        teachFreight(read.id, Number(tile), size).catch((e: unknown) => setError(messageOf(e)))
      }
      onClose()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }
  const active = Object.values(state.contracts).filter((c) => c.status === 'active')
  const heading = (row: FreightRow): string =>
    row.skipped ? (row.title ?? 'SKIPPED') : row.blocks.includes('unmatched') ? 'NOT IN BCA?' : row.blocks.includes('ambiguous') ? 'WHICH CONTRACT?' : (row.title ?? '?')

  return (
    <aside ref={drawerRef} className="drawer panel" role="dialog" tabIndex={-1} aria-label="Freight review">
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
        {freight.blocks.includes('no-places') && <p className="amber">THE PLACE LIST HAD NOT ARRIVED — CHECK THE CONTRACTS</p>}
        {freight.rows.map((row) => {
          const share = freight.totals.shares.find((s) => s.key === row.key)!
          const groups = share.groups.map((g) => read.freight!.groups[g]!)
          const tiles = groups.flatMap((g) => g.tiles)
          const headerRead = groups.find((g) => g.title !== null)?.title ?? null
          const mustPick = row.blocks.includes('unmatched') || row.blocks.includes('ambiguous')
          const showPicker = mustPick || picking === row.key
          const pickFrom = row.candidates.length > 0 && row.blocks.includes('ambiguous') ? row.candidates : active.map((c) => c.id)
          const assign = (id: string): void => {
            set('contracts', Object.fromEntries(share.groups.map((g) => [g, id])))
            setPicking(null)
          }
          return (
            <section key={row.key} className="panel" aria-label={row.title ?? 'Unknown contract'}>
              <h3 className="label">{heading(row)}</h3>
              {headerRead && row.title !== headerRead && <p className="label mono">READ: {headerRead}</p>}
              {!mustPick && (
                <button type="button" className="touch-target" aria-expanded={picking === row.key} onClick={() => setPicking((p) => (p === row.key ? null : row.key))}>
                  CONTRACT · CHANGE
                </button>
              )}
              {showPicker && (
                <div role="group" aria-label="Choose the contract" className="freight-choices">
                  {pickFrom.map((id) => (
                    <button key={id} type="button" className="touch-target" aria-pressed={row.contractId === id} onClick={() => assign(id)}>
                      {state.contracts[id]?.title ?? id}
                    </button>
                  ))}
                  <button type="button" className="touch-target" aria-pressed={row.skipped} onClick={() => assign(SKIP_CONTRACT)}>
                    NOT IN BCA / SKIP
                  </button>
                </div>
              )}
              {row.legOptions.length > 0 && (
                <div role="group" aria-label="Choose the pickup" className="freight-choices">
                  {row.legOptions.map((l) => (
                    <button key={l.legId} type="button" className="touch-target" aria-pressed={row.leg?.legId === l.legId} onClick={() => set('legs', { [l.contractId]: l.legId })}>
                      {l.commodity} · {placeName(l.location)}
                    </button>
                  ))}
                </div>
              )}
              <div className="freight-tiles">
                {tiles.map((t) => {
                  const size = choices.sizes?.[t.index] ?? t.size
                  const count = choices.counts?.[t.index] ?? t.count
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
              {row.alternatives.length > 0 && share.scu !== null && (
                <div role="group" aria-label="Which amount?" className="freight-choices">
                  <button type="button" className="touch-target" aria-pressed={choices.amounts?.[row.key] === undefined} onClick={() => setChoices((c) => ({ ...c, amounts: omit(c.amounts, row.key) }))}>
                    USE TILES · {share.scu} SCU
                  </button>
                  {row.alternatives.map((a) => (
                    <button key={a.label} type="button" className="touch-target" aria-pressed={choices.amounts?.[row.key] === a.scu} onClick={() => set('amounts', { [row.key]: a.scu })}>
                      USE {a.label} · {a.scu} SCU
                    </button>
                  ))}
                </div>
              )}
              {[...row.notes, ...row.blocks.flatMap((b) => (BLOCK_TEXT[b] ? [BLOCK_TEXT[b]] : []))].map((text) => (
                <p key={text} className="label amber">
                  {text}
                </p>
              ))}
              {!row.recorded && !row.skipped && <p className="label red-text">NOT RECORDED BY CONFIRM</p>}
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

const omit = (o: Readonly<Record<string, number>> | undefined, key: string): Record<string, number> => Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => k !== key))
