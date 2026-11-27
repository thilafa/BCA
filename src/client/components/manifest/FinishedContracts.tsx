import { contractEarning } from '@core/model/run'
import type { Contract } from '@core/model/types'
import { auecText, finishedText } from './runsModel'

export interface FinishedContractsProps {
  /** the finished contracts still in the state (until ARCHIVE RUN), in the order they ended */
  contracts: Contract[]
  /** opens the contract detail panel */
  onOpen: (contractId: string) => void
}

/**
 * The contracts this run finished (Polish 4), greyed under the active ones until the run is archived:
 * `DELIVERED ✓`, `FAILED` or `ABANDONED`, with what each earned (≈ in amber without the log's payment).
 */
export function FinishedContracts({ contracts, onOpen }: FinishedContractsProps): React.JSX.Element | null {
  if (contracts.length === 0) return null
  return (
    <section className="finished" aria-label="FINISHED CONTRACTS">
      <h2 className="label">FINISHED · UNTIL ARCHIVED</h2>
      <ul className="finished-list">
        {contracts.map((c) => {
          const earned = contractEarning(c)
          return (
            <li key={c.id}>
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
            </li>
          )
        })}
      </ul>
    </section>
  )
}
