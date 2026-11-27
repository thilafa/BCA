// The FREIGHT MANAGER terminal read (Polish 2 §4): what the text and the thumbnails say, before it is matched to
// contracts. Shared by the main process (which reads the screen) and the clients (which combine and apply it).

/** A rectangle in pixels of the captured crop. */
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** One OCR text line (the shape of the main process's OcrLine; core takes no main-process types). */
export interface TextLine {
  text: string
  /** 0..1 */
  confidence: number
  box: Rect
}

/** A decoded image: 4 bytes per pixel in B, G, R, A order, rows top to bottom (the main process's Bitmap). */
export interface Bitmap {
  width: number
  height: number
  data: Uint8Array
}

export type FreightPanel = 'elevator' | 'warehouse'

/** A panel's "SELECTED: n" and "CAPACITY: used/total SCU"; null where it was not read. */
export interface PanelCounts {
  selected: number | null
  used: number | null
  total: number | null
}

/** A tile as the text shows it: its count badge. */
export interface TileText {
  /** null: the badge's digits were not read (an X alone, or a tile found by its thumbnail only) */
  count: number | null
  /** the badge was read through a look-alike (XB for X8), with low confidence, or not at all */
  countUncertain: boolean
  /** the badge, or where it would be for a tile found by its thumbnail */
  badge: Rect
}

/** A contract header with its tiles, in one panel. */
export interface GroupText {
  panel: FreightPanel
  /** the contractor line ("RED WIND LINEHAUL"); null when not read */
  contractor: string | null
  /** the title text as read (its lines joined); null when no header text was found above the tiles */
  title: string | null
  titleConfidence: number
  /** a badge row with no header text above it: it may wrap the previous contract's tiles, or its header was missed */
  continues: boolean
  tiles: TileText[]
}

/** Everything the parser takes from the terminal's text. */
export interface FreightText {
  elevator: PanelCounts
  warehouse: PanelCounts
  groups: GroupText[]
  /** the distance between neighbouring tiles, in pixels (the badge spacing, else estimated from the badge
   * height); null without badges */
  pitch: number | null
  /** the rows' tilt, dy/dx (the terminal is seen at an angle) */
  slope: number
  /** where the warehouse panel starts, in pixels */
  splitX: number
}

export const FREIGHT_BOX_SIZES = [1, 2, 4, 8, 16, 24, 32] as const

/** How a tile's box size was decided. */
export type SizeSource = 'template' | 'geometry'

/** A tile as read: its count and its box size, if one could be told. */
export interface FreightTileRead {
  /** the tile's position in the read (groups in order, tiles left to right, row by row): the teach key */
  index: number
  /** null: not read (the review asks for it) */
  count: number | null
  countUncertain: boolean
  size: number | null
  /** the size is a confident guess (not amber) */
  confident: boolean
  source: SizeSource | null
}

export interface FreightGroupRead {
  panel: FreightPanel
  contractor: string | null
  title: string | null
  /** the title was read with low confidence */
  titleUncertain: boolean
  /** a row of tiles under no header: prefilled as the previous header's contract, never applied on its own */
  continues?: boolean
  tiles: FreightTileRead[]
}

/** A freight terminal read, as ReadResult.freight carries it. */
export interface FreightRead {
  elevator: PanelCounts
  warehouse: PanelCounts
  groups: FreightGroupRead[]
}
