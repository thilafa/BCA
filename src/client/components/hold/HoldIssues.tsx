import type { BoxInfo, HoldIssue } from './stopView'

const TEXT: Record<HoldIssue['kind'], string> = {
  unplaced: "DOESN'T FIT THE DELIVERY-ORDER LAYOUT",
  peel: 'PEEL · OUT OF DELIVERY ORDER',
  flank: 'FLANK · PINS A NEIGHBOUR',
  dig: 'DIG · BURIED'
}

export interface HoldIssuesProps {
  issues: HoldIssue[]
  info: (boxId: string) => BoxInfo
}

/** Boxes without a spot (red) and boxes the planner conceded (amber), compactly. */
export function HoldIssues({ issues, info }: HoldIssuesProps): React.JSX.Element | null {
  if (issues.length === 0) return null
  return (
    <ul className="hold-issues" aria-label="Hold issues">
      {issues.map(({ boxId, kind }) => {
        const b = info(boxId)
        return (
          <li key={`${boxId}|${kind}`} className={kind === 'unplaced' ? 'red' : 'amber'}>
            <span className="mono">{b.size} SCU</span> · {b.commodity} · {b.contract} — {TEXT[kind]}
          </li>
        )
      })}
    </ul>
  )
}
