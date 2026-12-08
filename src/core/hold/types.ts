export type Face = 'x+' | 'x-' | 'y+' | 'y-' | 'z+' | 'z-'
/** a side of a bay or a ship, never its roof or floor */
export type HorizontalFace = 'x+' | 'x-' | 'z+' | 'z-'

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
  /**
   * the sides authored as an exit (bay axes), where cargo comes in and out; absent when the bay has no authored
   * faces (then nothing is known, and nothing is guessed)
   */
  exits?: HorizontalFace[]
  /**
   * the sides authored as an aisle (bay axes): open floor beside the bay that cargo can be pulled into (the Ironclad's
   * centre aisle); absent when the markup names none. The region planner fills a band from the far side toward it
   */
  aisles?: HorizontalFace[]
}

/**
 * Where the ship's bow is in the grid data frame. `known` when the grid markup authors it (its `frame.fore`);
 * otherwise the grid data convention (z-), which nobody has checked for that ship.
 */
export interface ShipFore {
  face: HorizontalFace
  known: boolean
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
  /** the bow; holdFor always sets it (absent on older plans: z-, not known) */
  fore?: ShipFore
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
  /** the destination it is delivered to: boxes for one destination share one region (HC-R3); absent: keyed by dropIndex */
  dest?: string
}

/**
 * The pseudo-bay of boxes aboard but off the grid (the owner's toggles and the excess over the
 * grid): no geometry, never support-checked. An off-grid placement's x is its slot on the pad
 * (0..), y = z = 0, and w/l/h are the box's own extents.
 */
export const OFFGRID_BAY = 'offgrid'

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

/** The hold after one planner event: boxes aboard, where they sit, and what could not be placed. */
export interface PlannerStep {
  placements: BoxPlacement[]
  /** aboard at this step off the grid (bayId OFFGRID_BAY), by pad slot */
  offGrid: BoxPlacement[]
  /** off-grid box ids that would fit on the grid from this step until their drop: MOVE BACK TO GRID */
  moveBack: string[]
  /** aboard at this step on the grid's share but no physical spot found (the delivery-order layout's limit) */
  unplaced: string[]
  concessions: Concession[]
  /** aboard at this step on the grid but apart from the rest of its destination's cargo (HC-R5); absent: none */
  separate?: string[]
}

export interface PlanHoldResult {
  steps: PlannerStep[]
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
  /**
   * boxes the owner keeps off the grid for their whole stay: they win over a fixed spot or a pin.
   * Beyond them, the excess over `capacity` goes off-grid too (see withOffGrid).
   */
  offGridPinned?: readonly string[]
  /** SCU the grid holds before boxes go off it (default: the loadable bays' cells) */
  capacity?: number
}

/** One box still to carry: aboard `${objectiveId}#${k}` or waiting `${legId}#${k}`, k as in objectiveBoxes. */
export interface HoldBox {
  id: string
  size: number
  objectiveId: string
  contractId: string
  /** null when the objective's destination is not a known location (aboard cargo still takes room) */
  destId: string | null
  commodity: string
}

/** A box to pull at a stop; order 1 = first to pull. */
export interface UnloadItem {
  boxId: string
  order: number
}

/** The hold at one plan stop (same index as PlanView.stops). */
export interface HoldStep {
  stopIndex: number
  /** where every box aboard sits after the stop */
  placements: BoxPlacement[]
  /** box ids picked up here */
  load: string[]
  /** box ids delivered here, nearest the bay exit first, then top-down */
  unload: UnloadItem[]
  /** aboard after the stop off the grid (PlannerStep.offGrid) */
  offGrid: BoxPlacement[]
  /** off-grid boxes that would fit on the grid after the stop: a suggestion, never applied */
  moveBack: string[]
  /** aboard after the stop on the grid's share but no spot in the delivery-order layout */
  unplaced: string[]
  concessions: Concession[]
}

/** The selected ship's hold along the route. */
export interface HoldView {
  /** null when no ship is selected */
  hold: ShipHold | null
  boxes: HoldBox[]
  /**
   * box sizes (SCU) by box index k (objectiveBoxes): keyed by objective id, its delivered then aboard
   * boxes; keyed by leg id, that leg's waiting boxes
   */
  boxSizes: Record<string, number[]>
  /** confirmed, still-valid placements of the boxes aboard now */
  current: BoxPlacement[]
  /**
   * the hold before the first stop: every box aboard now, confirmed ones at their spots and the
   * others where the planner puts them, on the grid or off it (empty without a ship). Stop i > 0
   * arrives with the hold steps[i - 1] leaves, so steps carry no copy of it.
   */
  initial: PlannerStep
  steps: HoldStep[]
  warnings: string[]
  /**
   * pins (`AppState.boxPins` keys) of active objectives that can never apply again: their box no longer
   * exists or their spot fails a geometric check (placementProblem). The store drops them from the state it
   * commits and reports them in parseWarnings (MOVED BOX(ES) LOST THEIR SPOT); a pin unhonored only for this
   * plan is not here: it stays and is counted in PLACEMENT(S) NO LONGER VALID
   */
  droppedPins?: string[]
}
