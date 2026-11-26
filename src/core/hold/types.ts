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
