export type Face = 'x+' | 'x-' | 'y+' | 'y-' | 'z+' | 'z-'

/**
 * One cargo bay in cells (1 cell = 1 SCU cube = 1.25 m). x = width, y = up, z = length;
 * x/y/z is the bay's min corner in ship space.
 */
export interface Bay {
  id: string
  name: string
  x: number
  y: number
  z: number
  w: number
  l: number
  h: number
  scu: number
  /** largest box (SCU) the bay accepts; null = no limit */
  maxSize: number | null
  /** physically separate section; bays sharing a group are one room */
  group: number
  /** false = shown but never auto-filled (secure holds, lift pads) */
  autoLoad: boolean
  moduleId: string | null
  /** the side cargo is peeled out of */
  exit: { axis: 'x' | 'z'; dir: -1 | 1 }
  /** the face cargo rests on */
  floor: Face
  /** visual-only euler spin in degrees; the planner ignores it */
  rot: [number, number, number]
}

export interface ShipHold {
  ship: string
  /** SCU of all listed bays */
  totalScu: number
  /** SCU the planner may fill (autoLoad bays only) */
  loadableScu: number
  /** 'fallback' = no grid known: one simple box-volume bay */
  layout: 'sccargo' | 'datamine' | 'fallback'
  /** bays are authored around world 0 (render at real coordinates instead of centring) */
  anchored: boolean
  bays: Bay[]
}

/** Raw reference JSON (cargo-grids.json and grid-faces.json), parsed by holdFor. */
export interface HoldData {
  grids: unknown
  faces: unknown
}

/** One box to place. `dropIndex` orders deliveries (0 = delivered first); `group` = objective id. */
export interface PlanBox {
  id: string
  size: number
  dropIndex: number
  group: string
}

/** Where a box sits: bay-local min corner and extents in cells (w along x, l along z, h along y). */
export interface BoxPlacement {
  boxId: string
  bayId: string
  x: number
  y: number
  z: number
  w: number
  l: number
  h: number
  /** turned 90° on the floor, so its long side runs the other way */
  rotated: boolean
}

/** One route stop, in order: boxes picked up and box ids delivered there. */
export interface HoldEvent {
  load: PlanBox[]
  drop: string[]
}

/** peel = out of delivery order, needs lift-outs; flank = pins a neighbour (game bug); dig = buried */
export type ConcessionKind = 'peel' | 'flank' | 'dig'

export interface Concession {
  boxId: string
  kind: ConcessionKind
}

/** The hold after one route stop: boxes aboard, where they sit, and what could not be placed. */
export interface HoldStep {
  placements: BoxPlacement[]
  /** aboard at this step but no physical spot found */
  unplaced: string[]
  concessions: Concession[]
}

export interface PlanHoldResult {
  steps: HoldStep[]
}

/** A box confirmed physically aboard: never moved. */
export interface FixedBox {
  box: PlanBox
  placement: BoxPlacement
}

export interface PlanHoldOpts {
  /**
   * boxes already aboard: aboard from step 0 at their exact placement until the event that
   * drops them (or to the end when none does); they need no load event
   */
  fixed: FixedBox[]
  /** user-dragged targets for boxes not yet loaded: honored when legal, else ignored */
  pins: BoxPlacement[]
}
