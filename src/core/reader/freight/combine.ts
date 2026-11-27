// What a freight terminal read says each contract has here (Polish 2 §4.4): the tiles' count × size per contract,
// checked against the elevator's and the warehouse selection's totals.
import type { FreightRead, FreightTileRead } from './types'

/** The owner's corrections in the review, by tile index (FreightTileRead.index). */
export interface FreightEdits {
  sizes?: Readonly<Record<number, number>>
  counts?: Readonly<Record<number, number>>
}

/** One contract's cargo on the terminal (or one unmatched header's). */
export interface FreightShare {
  /** the contract id, or `group:<i>` for a header that matched none */
  key: string
  contractId: string | null
  /** the read's group indices that make it up */
  groups: number[]
  /** SCU on the elevator and in the warehouse; null where a tile's count or size is unknown */
  elevatorScu: number | null
  warehouseScu: number | null
  /** the whole: elevator + warehouse; null when either is unknown */
  scu: number | null
  /** a size or count is a guess, or a check failed: amber, never auto-applied */
  uncertain: boolean
}

export interface FreightTotals {
  shares: FreightShare[]
  /** the SCU on the elevator by its CAPACITY (elevator used less the warehouse selection), null when not read */
  elevatorItems: number | null
  /** failed checks, as banner text */
  mismatches: string[]
  /** tiles whose count or size a check worked out, by index (shown as the review's values) */
  solved: Record<number, { count: number; size: number }>
}

interface TileNow {
  tile: FreightTileRead
  share: number
  count: number | null
  size: number | null
  sure: boolean
}

const sum = (xs: (number | null)[]): number | null => (xs.some((x) => x === null) ? null : xs.reduce<number>((a, b) => a + b!, 0))
const scuOf = (t: TileNow): number | null => (t.count === null || t.size === null ? null : t.count * t.size)

/**
 * Each matched contract's SCU on the terminal, with the checks:
 * - the elevator: its CAPACITY used less the warehouse selection is what the elevator holds. When all elevator
 *   tiles are one contract's, a different tile sum is a mismatch and the CAPACITY number wins; tiles it confirms
 *   are sure. With tiles of several contracts it only checks.
 * - the warehouse selection: the warehouse CAPACITY used is the selected tiles' SCU. With every tile selected
 *   it must be their sum. With the selection's count not read, the whole warehouse or one contract adding up to
 *   it is confirmed, and nothing is a mismatch.
 * A check with exactly one unknown tile works it out (its count from its size, or its size from its count).
 * `contractOf` gives each group's contract (null: unmatched).
 */
export function combineFreight(read: FreightRead, contractOf: (group: number) => string | null, edits: FreightEdits = {}): FreightTotals {
  const keys: string[] = []
  const keyOf = read.groups.map((_, i) => {
    const id = contractOf(i)
    const key = id ?? `group:${i}`
    if (!keys.includes(key)) keys.push(key)
    return key
  })
  const tiles: TileNow[] = read.groups.flatMap((g, gi) =>
    g.tiles.map((tile): TileNow => {
      const size = edits.sizes?.[tile.index] ?? tile.size
      const count = edits.counts?.[tile.index] ?? tile.count
      const sizeSure = edits.sizes?.[tile.index] !== undefined || (tile.size !== null && tile.confident)
      const countSure = edits.counts?.[tile.index] !== undefined || (tile.count !== null && !tile.countUncertain)
      return { tile, share: keys.indexOf(keyOf[gi]!), count, size, sure: sizeSure && countSure }
    })
  )
  const panelOf = new Map(read.groups.flatMap((g) => g.tiles.map((t) => [t.index, g.panel] as const)))
  const inElevator = tiles.filter((t) => panelOf.get(t.tile.index) === 'elevator')
  const inWarehouse = tiles.filter((t) => panelOf.get(t.tile.index) === 'warehouse')
  const mismatches: string[] = []
  const solved: FreightTotals['solved'] = {}
  /** a share whose elevator part is the CAPACITY number (the elevator wins) */
  const elevatorWins = new Map<number, number>()
  const flagged = new Set<number>()

  /**
   * Checks `set` against `total`: confirms it, works out its one unknown tile, or reports a mismatch. `solveSure`:
   * a worked-out tile is sure (false when it is not known that `set` is what the total counts).
   */
  const check = (set: TileNow[], total: number, what: string, solveSure = true): 'ok' | 'mismatch' | 'unknown' => {
    const unknown = set.filter((t) => scuOf(t) === null)
    const known = sum(set.filter((t) => scuOf(t) !== null).map(scuOf)) ?? 0
    if (unknown.length === 1) {
      const t = unknown[0]!
      const left = total - known
      if (t.size !== null && t.count === null && left > 0 && left % t.size === 0) t.count = left / t.size
      else if (t.count !== null && t.size === null && left > 0 && left % t.count === 0 && [1, 2, 4, 8, 16, 24, 32].includes(left / t.count)) t.size = left / t.count
      if (scuOf(t) === null) return 'unknown'
      solved[t.tile.index] = { count: t.count!, size: t.size! }
      if (solveSure) for (const s of set) s.sure = true
      else t.sure = false
      return 'ok'
    }
    if (unknown.length > 1) return 'unknown'
    if (known !== total) {
      mismatches.push(`${what} SHOWS ${total} SCU, THE TILES ADD UP TO ${known}`)
      return 'mismatch'
    }
    // the tiles add up to the terminal's own number: their sizes are right
    for (const s of set) s.sure = true
    return 'ok'
  }

  const { elevator, warehouse } = read
  const elevatorItems = elevator.used === null ? null : Math.max(0, elevator.used - (warehouse.used ?? 0))
  if (elevatorItems !== null) {
    const owners = [...new Set(inElevator.map((t) => t.share))]
    if (owners.length === 1) {
      const owner = owners[0]!
      const outcome = check(inElevator, elevatorItems, 'THE ELEVATOR')
      // the elevator's number is read, not guessed: it stands for tiles whose sizes are unknown, and wins over a
      // tile sum that disagrees (which still turns the read amber)
      if (outcome !== 'ok') elevatorWins.set(owner, elevatorItems)
      if (outcome === 'mismatch') flagged.add(owner)
    } else if (owners.length > 1) {
      if (check(inElevator, elevatorItems, 'THE ELEVATOR') === 'mismatch') owners.forEach((o) => flagged.add(o))
    } else if (elevatorItems > 0) {
      // the elevator holds cargo whose tiles were not read: with one contract on screen it is that one's
      mismatches.push(`THE ELEVATOR HOLDS ${elevatorItems} SCU NOT READ`)
      if (keys.length === 1) {
        elevatorWins.set(0, elevatorItems)
        flagged.add(0)
      }
    }
  }
  // the warehouse selection: CAPACITY used is the SCU of the selected tiles
  if (warehouse.used !== null && warehouse.used > 0 && inWarehouse.length > 0) {
    const before = mismatches.length
    const used = warehouse.used
    if (warehouse.selected === inWarehouse.length) check(inWarehouse, used, 'THE WAREHOUSE SELECTION')
    else if (warehouse.selected === null) {
      // the count of selected tiles was not read: the whole warehouse, or one contract's tiles, adding up to the
      // selection confirms them; one unknown tile is worked out as if all were selected, but stays amber
      const known = inWarehouse.every((t) => scuOf(t) !== null)
      const total = sum(inWarehouse.map(scuOf))
      if (!known) check(inWarehouse, used, 'THE WAREHOUSE SELECTION', false)
      else if (total === used) for (const t of inWarehouse) t.sure = true
      else
        for (const share of new Set(inWarehouse.map((t) => t.share))) {
          const mine = inWarehouse.filter((t) => t.share === share)
          if (sum(mine.map(scuOf)) === used) for (const t of mine) t.sure = true
        }
      mismatches.splice(before)
    }
    if (mismatches.length > before) for (const t of inWarehouse) flagged.add(t.share)
  }

  const shares = keys.map((key, i): FreightShare => {
    const mine = (set: TileNow[]): TileNow[] => set.filter((t) => t.share === i)
    const won = elevatorWins.get(i)
    const elevatorScu = won ?? sum(mine(inElevator).map(scuOf))
    const warehouseScu = sum(mine(inWarehouse).map(scuOf))
    const unsure = [...(won === undefined ? mine(inElevator) : []), ...mine(inWarehouse)].some((t) => !t.sure)
    return {
      key,
      contractId: key.startsWith('group:') ? null : key,
      groups: keyOf.flatMap((k, gi) => (k === key ? [gi] : [])),
      elevatorScu,
      warehouseScu,
      scu: elevatorScu === null || warehouseScu === null ? null : elevatorScu + warehouseScu,
      uncertain: unsure || flagged.has(i) || elevatorScu === null || warehouseScu === null
    }
  })
  return { shares, elevatorItems, mismatches, solved }
}
