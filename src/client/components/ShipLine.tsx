import type { Ship } from '@core/data/reference'
import { Tip } from '../help/Tip'

/** Ships whose name contains every word of the query (case-insensitive). */
export function filterShips(query: string, ships: Ship[]): Ship[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return ships.filter((s) => words.every((w) => s.name.toLowerCase().includes(w)))
}

/**
 * One ship as the picker lists it, on two lines: the name with the row's full width, then capacity · largest
 * container (MAX BOX). The settings columns are narrow: side columns next to the name cut it to a few letters.
 */
export function ShipLine({ ship, tips = false }: { ship: Ship; tips?: boolean }): React.JSX.Element {
  const maxBox = ship.containerSizes.length ? Math.max(...ship.containerSizes) : null
  return (
    <span className="ship-line">
      <span className="ship-name" title={ship.name}>
        {ship.name}
      </span>
      <span className="ship-meta">
        <span className="ship-scu mono">{ship.scu} SCU</span>
        {' · '}
        {tips ? (
          <Tip help="ship.maxBox">
            <span className={`ship-maxbox${maxBox === null ? ' amber' : ''}`}>{maxBox === null ? 'NO SIZE DATA' : `MAX BOX ${maxBox}`}</span>
          </Tip>
        ) : (
          <span className={`ship-maxbox${maxBox === null ? ' amber' : ''}`}>{maxBox === null ? 'NO SIZE DATA' : `MAX BOX ${maxBox}`}</span>
        )}
      </span>
    </span>
  )
}
