import { useEffect, useRef, useState } from 'react'
import { canRestore } from '@core/model/complete'
import { contractEarning } from '@core/model/run'
import type { Contract } from '@core/model/types'
import { Tip } from '../../help/Tip'
import { auecText, finishedText } from './runsModel'

export interface FinishedContractsProps {
  /** the finished contracts still in the state (until ARCHIVE RUN), in the order they ended */
  contracts: Contract[]
  /** opens the contract detail panel */
  onOpen: (contractId: string) => void
  /**
   * brings an abandoned contract, or one the owner completed (CC-R3), back to the route; while a returned promise is
   * pending the row's actions wait
   */
  onRestore: (contractId: string) => void | Promise<unknown>
  /** deletes a finished contract for good (after the row's inline confirm); pending like onRestore */
  onRemove: (contractId: string) => void | Promise<unknown>
}

/**
 * The contracts this run finished (Polish 4), greyed under the active ones until the run is archived:
 * `DELIVERED ✓`, `FAILED` or `ABANDONED`, with what each earned (≈ in amber without the log's payment).
 * An abandoned one, or one the owner completed while the game log has not (CC-R3), can be RESTOREd; any can be REMOVEd after an inline confirm on the row. A row's RESTORE / REMOVE
 * is sent once: its buttons wait while the command is pending.
 */
export function FinishedContracts({ contracts, onOpen, onRestore, onRemove }: FinishedContractsProps): React.JSX.Element | null {
  const [asking, setAsking] = useState<string | null>(null)
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set())
  // the ids in flight, read synchronously so a second tap before the re-render is ignored too
  const inFlight = useRef(new Set<string>())
  const cancelRef = useRef<HTMLButtonElement>(null)
  // an ask whose row left the list is forgotten (it does not come back asking with the row)
  if (asking !== null && !contracts.some((c) => c.id === asking)) setAsking(null)
  // the ask opens on its safe choice
  useEffect(() => {
    if (asking !== null) cancelRef.current?.focus()
  }, [asking])

  const runAction = (id: string, action: (contractId: string) => void | Promise<unknown>): void => {
    if (inFlight.current.has(id)) return
    const settle = (): void => {
      inFlight.current.delete(id)
      setPending(new Set(inFlight.current))
    }
    inFlight.current.add(id)
    setPending(new Set(inFlight.current))
    try {
      void Promise.resolve(action(id)).then(settle, settle)
    } catch (e) {
      settle()
      throw e
    }
  }

  if (contracts.length === 0) return null
  return (
    <section className="finished" aria-label="FINISHED CONTRACTS">
      <h2 className="label">FINISHED · UNTIL ARCHIVED</h2>
      <ul className="finished-list">
        {contracts.map((c) => {
          const earned = contractEarning(c)
          const busy = pending.has(c.id)
          if (asking === c.id) {
            return (
              <li key={c.id} data-contract-id={c.id} className="finished-item asking" role="group" aria-label={`Remove contract ${c.title}`}>
                {/* only the quoted title may ellipsize: the consequence always shows, wrapping when it must */}
                <span className="finished-ask mono">
                  REMOVE{' '}
                  <span className="finished-ask-title ellipsis" title={c.title}>
                    "{c.title}"?
                  </span>{' '}
                  NOT IN HISTORY OR EARNINGS.
                </span>
                <Tip help="finished.remove" button>
                  <button
                    type="button"
                    className="finished-remove touch-target"
                    disabled={busy}
                    onClick={() => {
                      setAsking(null)
                      runAction(c.id, onRemove)
                    }}
                  >
                    REMOVE
                  </button>
                </Tip>
                <button ref={cancelRef} type="button" className="touch-target" onClick={() => setAsking(null)}>
                  CANCEL
                </button>
              </li>
            )
          }
          return (
            <li key={c.id} data-contract-id={c.id} className="finished-item">
              <button type="button" className="finished-row touch-target" aria-label={`${c.title} · ${finishedText(c.status)}`} onClick={() => onOpen(c.id)}>
                <span className="mono ellipsis finished-title" title={c.title}>
                  {c.title}
                </span>
                <span className={`finished-status ${c.status}`}>{finishedText(c.status)}</span>
                <span className="mono finished-earned">
                  {earned ? (
                    <>
                      {earned.estimated && <span className="amber">≈ </span>}
                      {auecText(earned.amount)} aUEC
                    </>
                  ) : (
                    '—'
                  )}
                </span>
              </button>
              {canRestore(c) && (
                <Tip help="finished.restore" button>
                  <button type="button" className="touch-target" disabled={busy} onClick={() => runAction(c.id, onRestore)}>
                    RESTORE
                  </button>
                </Tip>
              )}
              <Tip help="finished.remove" button>
                <button type="button" className="finished-remove touch-target" disabled={busy} onClick={() => setAsking(c.id)}>
                  REMOVE
                </button>
              </Tip>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
