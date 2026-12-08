import type { BoxInfo } from './stopView'

/** a box without a planned spot, below 90 % of the ship */
const UNPLACED = "DOESN'T FIT THE DELIVERY-ORDER LAYOUT"
/** a box without a planned spot while the hold is nearly full: put it where it fits */
const NEAR_FULL = 'NO PLANNED SPOT — PLACE WHERE IT FITS'

const boxes = (n: number): string => `${n} BOX${n === 1 ? '' : 'ES'}`

/** One stop whose unload is really blocked: its name, the boxes delivered there that cannot come out, how many to lift out. */
export interface BlockedLine {
  stopIndex: number
  stop: string
  stuck: BoxInfo[]
  liftOut: number
}

export interface HoldIssuesProps {
  /** stops whose unload is really blocked (blockedStops), in route order */
  blocked: BlockedLine[]
  /** boxes without a spot on arrival or after the stop (unplacedOf) */
  unplaced: BoxInfo[]
  /** the hold is at 90% of the ship or more: a box without a spot is the layout's packing limit, not an error (MP-R9) */
  nearFull?: boolean
}

/** `GOLD ×2, AGRICIUM` from the boxes' commodities, in first-seen order */
function cargoOf(list: BoxInfo[]): string {
  const counts = new Map<string, number>()
  for (const b of list) counts.set(b.commodity, (counts.get(b.commodity) ?? 0) + 1)
  return [...counts].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(', ')
}

interface UnplacedGroup {
  key: string
  contract: string
  destination: string | null
  list: BoxInfo[]
}

/** boxes without a spot, one group per contract and destination, in first-seen order */
function groupUnplaced(list: BoxInfo[]): UnplacedGroup[] {
  const groups = new Map<string, UnplacedGroup>()
  for (const b of list) {
    const key = `${b.contractId || b.contract}|${b.destId ?? ''}`
    const g = groups.get(key) ?? { key, contract: b.contract, destination: b.destination, list: [] }
    g.list.push(b)
    groups.set(key, g)
  }
  return [...groups.values()]
}

/**
 * The hold's real problems, compactly (HWC-R1/R3): one amber line per stop whose unload is really blocked, and one line
 * per contract and destination for boxes without a spot (red; amber near full, MP-R9). Never a line per box.
 */
export function HoldIssues({ blocked, unplaced, nearFull = false }: HoldIssuesProps): React.JSX.Element | null {
  if (blocked.length === 0 && unplaced.length === 0) return null
  return (
    <ul className="hold-issues" aria-label="Hold issues">
      {blocked.map((b) => (
        <li key={`stop|${b.stopIndex}`} className="amber">
          AT {b.stop.toUpperCase()}: LIFT OUT {boxes(b.liftOut)} FIRST · FOR {cargoOf(b.stuck).toUpperCase()}
        </li>
      ))}
      {groupUnplaced(unplaced).map((g) => {
        const scu = g.list.reduce((n, b) => n + b.size, 0)
        return (
          <li key={`unplaced|${g.key}`} className={nearFull ? 'amber' : 'red'}>
            <span className="mono">{scu} SCU</span> · {boxes(g.list.length)} · {cargoOf(g.list)} · {g.contract}
            {g.destination ? ` → ${g.destination}` : ''} — {nearFull ? NEAR_FULL : UNPLACED}
          </li>
        )
      })}
    </ul>
  )
}
