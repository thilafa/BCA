import { useState } from 'react'
import type { AppState } from '@core/model/types'
import { BOX_SIZES } from '@core/model/types'
import { allowedBoxSizes } from '@core/plan/boxes'
import { useBca } from '../BcaProvider'
import { Tip } from '../help/Tip'

/**
 * Reader asks §3: an active contract with no max box size, of which nothing was collected yet, is asked to
 * CONFIRM MAX BOX on its pickup stop cards. Once anything is collected the box mix is set, so the panel goes.
 */
export function needsMaxBoxAtPickup(state: AppState, contractId: string): boolean {
  const c = state.contracts[contractId]
  if (!c || c.status !== 'active' || c.maxBoxSize !== null) return false
  return c.objectives.every(
    (o) => (state.aboard[o.id] ?? 0) === 0 && (state.delivered[o.id] ?? 0) === 0 && o.pickups.every((l) => (state.collected[l.id] ?? 0) === 0)
  )
}

/**
 * CONFIRM MAX BOX for a contract without a max box size: `chip` is the Manifest row's amber chip that opens the size
 * row; `panel` is the pickup stop card's panel with the planned box estimate. A size sends the same `field.edit`
 * (maxBoxSize) the contract editor sends; the answer then makes both disappear.
 */
export function ConfirmMaxBox({
  contractId,
  title,
  estimate,
  variant
}: {
  contractId: string
  title: string
  /** the planned boxes of this contract's pickup at the stop (panel); null on the chip */
  estimate: number[] | null
  variant: 'chip' | 'panel'
}): React.JSX.Element {
  const { state, ships, send } = useBca()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const allowed = allowedBoxSizes(ships.find((s) => s.name === state?.shipName) ?? null)
  const sizes = BOX_SIZES.filter((s) => allowed.includes(s))

  const choose = async (value: number): Promise<void> => {
    setError(null)
    const ack = await send({ type: 'field.edit', origin: 'user', contractId, objectiveId: null, field: 'maxBoxSize', value })
    if (!ack.ok) setError(ack.error ?? 'The server rejected the max box size')
  }

  const row = (
    <div className="max-box-sizes" role="group" aria-label={`MAX BOX ${title}`}>
      {sizes.map((n) => (
        <button key={n} type="button" className="touch-target mono" aria-label={`Max box ${n} SCU`} onClick={() => void choose(n)}>
          {n}
        </button>
      ))}
    </div>
  )
  const problem = error && (
    <p className="red contract-error" role="alert">
      {error}
    </p>
  )

  if (variant === 'chip') {
    return (
      <div className="max-box-ask">
        <Tip help="contract.confirmMaxBox" button>
          <button type="button" className="chip amber touch-target mono" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            CONFIRM MAX BOX
          </button>
        </Tip>
        {open && row}
        {problem}
      </div>
    )
  }

  return (
    <div className="max-box-panel" role="group" aria-label={`CONFIRM MAX BOX ${title}`}>
      <div className="max-box-title mono amber">
        <Tip help="contract.confirmMaxBox">
          <span>CONFIRM MAX BOX</span>
        </Tip>
        {` · ${title}`}
      </div>
      {row}
      {estimate && estimate.length > 0 && <div className="max-box-estimate mono amber">BOXES ESTIMATED LARGEST FIRST: {estimate.join(' + ')}</div>}
      {problem}
    </div>
  )
}
