import type { FreightPanel, FreightRead, PanelCounts } from '@core/reader/freight/types'

/** [count, size, confident = true, countUncertain = false] */
export type TileSpec = [number | null, number | null, boolean?, boolean?]

export interface GroupSpec {
  panel?: FreightPanel
  title: string | null
  tiles: TileSpec[]
}

const counts = (over: Partial<PanelCounts> = {}): PanelCounts => ({ selected: null, used: null, total: null, ...over })

/** A freight read; tile indices count from 0 across the groups, in order. */
export function freightRead(groups: GroupSpec[], panels: { elevator?: Partial<PanelCounts>; warehouse?: Partial<PanelCounts> } = {}): FreightRead {
  let index = 0
  return {
    elevator: counts({ used: 0, total: 896, ...panels.elevator }),
    warehouse: counts({ used: 0, total: 5000, ...panels.warehouse }),
    groups: groups.map((g) => ({
      panel: g.panel ?? 'warehouse',
      contractor: 'RED WIND LINEHAUL',
      title: g.title,
      titleUncertain: false,
      tiles: g.tiles.map(([count, size, confident = true, countUncertain = false]) => ({
        index: index++,
        count,
        countUncertain,
        size,
        confident,
        source: size === null ? null : ('geometry' as const)
      }))
    }))
  }
}
