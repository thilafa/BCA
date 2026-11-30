import { useState } from 'react'
import { contractEarning } from '@core/model/run'
import type { Contract } from '@core/model/types'
import { Tip } from '../../help/Tip'
import { auecText, finishedText } from './runsModel'

export interface FinishedContractsProps {
  /** the finished contracts still in the state (until ARCHIVE RUN), in the order they ended */
  contracts: Contract[]
  /** opens the contract detail panel */
  onOpen: (contractId: string) => void
  /** brings an abandoned contract back to the route */
  onRestore: (contractId: string) => void
  /** deletes a finished contract for good (after the row's inline confirm) */
  onRemove: (contractId: string) => void
}

/**
 * The contracts this run finished (Polish 4), greyed under the active ones until the run is archived:
 * `DELIVERED ✓`, `FAILED` or `ABANDONED`, with what each earned (≈ in amber without the log's payment).
 * An abandoned one can be RESTOREd; any can be REMOVEd after an inline confirm on the row.
 */
export function FinishedContracts({ contracts, onOpen, onRestore, onRemove }: FinishedContractsProps): React.JSX.Element | null {
  const [asking, setAsking] = useState<string | null>(null)
  if (contracts.length === 0) return null
  return (
    <section className="finished" aria-label="FINISHED CONTRACTS">
      <h2 className="label">FINISHED · UNTIL ARCHIVED</h2>
      <ul className="finished-list">
        {contracts.map((c) => {
          const earned = contractEarning(c)
          if (asking === c.id) {
            return (
              <li key={c.id} data-contract-id={c.id} className="finished-item asking">
                <span className="finished-ask mono ellipsis">REMOVE "{c.title}"? NOT IN HISTORY OR EARNINGS.</span>
                <Tip help="finished.remove" button>
                  <button
                    type="button"
                    className="finished-remove touch-target"
                    onClick={() => {
                      setAsking(null)
                      onRemove(c.id)
                    }}
                  >
                    REMOVE
                  </button>
                </Tip>
                <button type="button" className="touch-target" onClick={() => setAsking(null)}>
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
              {c.status === 'abandoned' && (
                <Tip help="finished.restore" button>
                  <button type="button" className="touch-target" onClick={() => onRestore(c.id)}>
                    RESTORE
                  </button>
                </Tip>
              )}
              <Tip help="finished.remove" button>
                <button type="button" className="finished-remove touch-target" onClick={() => setAsking(c.id)}>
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
