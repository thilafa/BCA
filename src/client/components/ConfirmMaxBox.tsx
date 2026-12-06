import { useState } from 'react'
import { codeOf, commodityCodes, commodityKey } from '@core/model/commodityCodes'
import type { AppState, Contract } from '@core/model/types'
import { BOX_SIZES } from '@core/model/types'
import type { CargoLine } from '@core/plan/buildPlan'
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
 * RK-R16: the panel's estimate, grouped by commodity: each commodity's cargo mark (as on the box tops), then its boxes
 * largest first; commodities in the order of the contract's objectives, `·` between them. E.g. `AL 16 + 4 · TI 8 + 2`.
 */
export function estimateByCommodity(lines: readonly CargoLine[], contract: Contract, codes: ReadonlyMap<string, string>): string {
  const rank = new Map<string, number>()
  for (const o of contract.objectives) {
    const key = commodityKey(o.commodity)
    if (!rank.has(key)) rank.set(key, rank.size)
  }
  const groups = new Map<string, { commodity: string; boxes: number[] }>()
  for (const l of lines) {
    const key = commodityKey(l.commodity)
    const group = groups.get(key) ?? { commodity: l.commodity, boxes: [] }
    group.boxes.push(...l.boxes)
    groups.set(key, group)
  }
  const at = (key: string): number => rank.get(key) ?? rank.size
  return [...groups]
    .filter(([, g]) => g.boxes.length > 0)
    .sort(([a], [b]) => at(a) - at(b))
    .map(([, g]) => `${codeOf(codes, g.commodity)} ${[...g.boxes].sort((a, b) => b - a).join(' + ')}`)
    .join(' · ')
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
  /** this contract's pick lines at the stop, whose planned boxes the panel shows (panel); null on the chip */
  estimate: readonly CargoLine[] | null
  variant: 'chip' | 'panel'
}): React.JSX.Element {
  const { state, ships, send } = useBca()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const allowed = allowedBoxSizes(ships.find((s) => s.name === state?.shipName) ?? null)
  const sizes = BOX_SIZES.filter((s) => allowed.includes(s))
  const contract = state?.contracts[contractId]
  const estimateText = estimate && contract ? estimateByCommodity(estimate, contract, commodityCodes(state)) : ''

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
      {estimateText !== '' && <div className="max-box-estimate mono amber">BOXES ESTIMATED LARGEST FIRST: {estimateText}</div>}
      {problem}
    </div>
  )
}
