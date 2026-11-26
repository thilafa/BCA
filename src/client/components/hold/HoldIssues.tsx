import type { BoxInfo, HoldIssue } from './stopView'

const TEXT: Record<HoldIssue['kind'], string> = {
  unplaced: "DOESN'T FIT THE DELIVERY-ORDER LAYOUT",
  peel: 'PEEL · OUT OF DELIVERY ORDER',
  flank: 'FLANK · PINS A NEIGHBOUR',
  dig: 'DIG · BURIED'
}

/** a box without a planned spot while the hold is nearly full: put it where it fits */
const NEAR_FULL = 'NO PLANNED SPOT — PLACE WHERE IT FITS'

export interface HoldIssuesProps {
  issues: HoldIssue[]
  info: (boxId: string) => BoxInfo
  /** the hold is at 90% of the ship or more: a box without a spot is the layout's packing limit, not an error (MP-R9) */
  nearFull?: boolean
}

/** Boxes without a spot (red; amber near full) and boxes the planner conceded (amber), compactly. */
export function HoldIssues({ issues, info, nearFull = false }: HoldIssuesProps): React.JSX.Element | null {
  if (issues.length === 0) return null
  return (
    <ul className="hold-issues" aria-label="Hold issues">
      {issues.map(({ boxId, kind }) => {
        const b = info(boxId)
        const red = kind === 'unplaced' && !nearFull
        const text = kind === 'unplaced' && nearFull ? NEAR_FULL : TEXT[kind]
        return (
          <li key={`${boxId}|${kind}`} className={red ? 'red' : 'amber'}>
            <span className="mono">{b.size} SCU</span> · {b.commodity} · {b.contract} — {text}
          </li>
        )
      })}
    </ul>
  )
}
