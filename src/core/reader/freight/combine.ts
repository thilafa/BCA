// What a freight terminal read says each contract has here (Polish 2 §4.4): the tiles' count × size per contract,
// checked against the elevator's and the warehouse selection's totals.
import type { FreightRead, FreightTileRead } from './types'

/** The owner's corrections in the review, by tile index (FreightTileRead.index). */
export interface FreightEdits {
  sizes?: Readonly<Record<number, number>>
  counts?: Readonly<Record<number, number>>
}

/** A total the terminal shows that the owner may take instead of the tile sum (offered only on a mismatch). */
export interface FreightAlternative {
  label: 'ELEVATOR' | 'WAREHOUSE SELECTION'
  scu: number
}

/** One contract's cargo on the terminal (or one unmatched header's). */
export interface FreightShare {
  /** the contract id, or `group:<i>` for a header that matched none */
  key: string
  contractId: string | null
  /** the read's group indices that make it up */
  groups: number[]
  /** SCU on the elevator and in the warehouse by the tiles; null where a tile's count or size is unknown */
  elevatorScu: number | null
  warehouseScu: number | null
  /** the whole by the tiles: elevator + warehouse; null when either is unknown */
  scu: number | null
  /** a size or count is a guess or unknown, or a check failed: amber, never auto-applied */
  uncertain: boolean
  /** on a mismatch of a single contract, the terminal's own total for it, for the owner to pick in the review */
  alternatives: FreightAlternative[]
}

export interface FreightTotals {
  shares: FreightShare[]
  /** the SCU on the elevator by its CAPACITY (elevator used less the warehouse selection); null when unknown */
  elevatorItems: number | null
  /** failed checks, as banner text */
  mismatches: string[]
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
 * Each contract's SCU by its tiles (count × size), with the terminal's totals as checks only (fix round 1):
 * - a total never fills in an unknown size or count, and a passing total never makes an unsure tile sure;
 * - the elevator holds its CAPACITY used less the warehouse selection's (unknown when either is unread, a
 *   mismatch when negative). Elevator tiles that add up to something else, or cargo on it with no tiles read, are
 *   a mismatch;
 * - with every warehouse tile selected, the warehouse CAPACITY used must be their sum;
 * - a mismatch turns the contracts it covers amber; with one contract it offers the terminal's total in the review.
 * `contractOf` gives each group's contract (null: unmatched).
 */
export function combineFreight(read: FreightRead, contractOf: (group: number) => string | null, edits: FreightEdits = {}): FreightTotals {
  const keys: string[] = []
  const keyOf = read.groups.map((_, i) => {
    const key = contractOf(i) ?? `group:${i}`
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
  const flagged = new Set<number>()
  const alternatives = new Map<number, FreightAlternative[]>()
  const tileSum = (set: TileNow[]): number | null => sum(set.map(scuOf))
  const sharesOf = (set: TileNow[]): number[] => [...new Set(set.map((t) => t.share))]

  const { elevator, warehouse } = read
  // what the warehouse selection holds: 0 when nothing is selected, else its CAPACITY used (null: unread)
  const selection = warehouse.used ?? (warehouse.selected === 0 ? 0 : null)
  let elevatorItems: number | null = null
  if (elevator.used !== null && selection !== null) {
    if (elevator.used >= selection) elevatorItems = elevator.used - selection
    else {
      mismatches.push(`THE ELEVATOR RULE DOES NOT HOLD (${elevator.used} SCU ON THE ELEVATOR, ${selection} SELECTED)`)
      keys.forEach((_, i) => flagged.add(i))
    }
  }

  if (elevatorItems !== null) {
    const owners = sharesOf(inElevator)
    const tilesSay = tileSum(inElevator)
    if (inElevator.length === 0 && elevatorItems > 0) {
      mismatches.push(`THE ELEVATOR HOLDS ${elevatorItems} SCU NOT READ`)
      keys.forEach((_, i) => flagged.add(i))
      if (keys.length === 1) alternatives.set(0, [{ label: 'ELEVATOR', scu: elevatorItems + (tileSum(inWarehouse) ?? 0) }])
    } else if (tilesSay !== null && tilesSay !== elevatorItems) {
      mismatches.push(`THE ELEVATOR SHOWS ${elevatorItems} SCU, THE TILES ADD UP TO ${tilesSay}`)
      owners.forEach((o) => flagged.add(o))
      if (owners.length === 1) {
        const rest = tileSum(inWarehouse.filter((t) => t.share === owners[0]))
        if (rest !== null) alternatives.set(owners[0]!, [{ label: 'ELEVATOR', scu: elevatorItems + rest }])
      }
    }
  }

  const allSelected = warehouse.selected !== null && warehouse.selected > 0 && warehouse.selected === inWarehouse.length
  if (allSelected && warehouse.used !== null) {
    const tilesSay = tileSum(inWarehouse)
    if (tilesSay !== null && tilesSay !== warehouse.used) {
      mismatches.push(`THE WAREHOUSE SELECTION SHOWS ${warehouse.used} SCU, THE TILES ADD UP TO ${tilesSay}`)
      const owners = sharesOf(inWarehouse)
      owners.forEach((o) => flagged.add(o))
      if (owners.length === 1) {
        const rest = tileSum(inElevator.filter((t) => t.share === owners[0]))
        if (rest !== null) alternatives.set(owners[0]!, [...(alternatives.get(owners[0]!) ?? []), { label: 'WAREHOUSE SELECTION', scu: warehouse.used + rest }])
      }
    }
  }

  const shares = keys.map((key, i): FreightShare => {
    const mine = (set: TileNow[]): TileNow[] => set.filter((t) => t.share === i)
    const elevatorScu = tileSum(mine(inElevator))
    const warehouseScu = tileSum(mine(inWarehouse))
    const unsure = [...mine(inElevator), ...mine(inWarehouse)].some((t) => !t.sure)
    return {
      key,
      contractId: key.startsWith('group:') ? null : key,
      groups: keyOf.flatMap((k, gi) => (k === key ? [gi] : [])),
      elevatorScu,
      warehouseScu,
      scu: elevatorScu === null || warehouseScu === null ? null : elevatorScu + warehouseScu,
      uncertain: unsure || flagged.has(i) || elevatorScu === null || warehouseScu === null,
      alternatives: alternatives.get(i) ?? []
    }
  })
  return { shares, elevatorItems, mismatches }
}
