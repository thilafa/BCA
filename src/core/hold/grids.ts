// Adapted from SuperCargo (MIT) — src/shared/cargoGrids.ts (gridsFor, deriveExit, deriveFloor)
import type { Bay, Face, HoldData, HorizontalFace, ShipFore, ShipHold } from './types'

type FaceKind = 'wall' | 'exit' | 'aisle' | 'floor'
type Faces = Partial<Record<Face, FaceKind>>
type Exit = Bay['exit']

interface RawGrid {
  id: string
  name: string
  x: number
  y: number
  z: number
  w: number
  l: number
  h: number
  scu: number
  maxSize?: number
  group?: number
  moduleId?: string
  autoLoad?: boolean
}
interface RawShipGrids {
  layout: 'sccargo' | 'datamine'
  grids: RawGrid[]
}
interface RawBayMarkup extends Partial<Omit<RawGrid, 'id'>> {
  id: string
  faces?: Faces
  rot?: [number, number, number]
  hidden?: boolean
}
interface RawShipMarkup {
  ship: string
  /** the authored bow and starboard sides (SuperCargo's grid markup; its 3D view assumes z- without one) */
  frame?: { fore?: unknown; starboard?: unknown }
  anchored?: boolean
  bays: RawBayMarkup[]
}

const DIR_TO_EXIT: Record<Face, Exit> = {
  'x+': { axis: 'x', dir: 1 },
  'x-': { axis: 'x', dir: -1 },
  'z+': { axis: 'z', dir: 1 },
  'z-': { axis: 'z', dir: -1 },
  'y+': { axis: 'z', dir: -1 },
  'y-': { axis: 'z', dir: -1 }
}
const DEFAULT_EXIT: Exit = DIR_TO_EXIT['z-']
const HORIZONTAL: HorizontalFace[] = ['x+', 'x-', 'z+', 'z-']
const isHorizontal = (v: unknown): v is HorizontalFace => (HORIZONTAL as unknown[]).includes(v)

/** The grid data convention when no frame is authored: the bow at z- (SuperCargo's view assumes the same). */
const CONVENTION_FORE: ShipFore = { face: 'z-', known: false }

function shipFore(markup: RawShipMarkup | undefined): ShipFore {
  const fore = markup?.frame?.fore
  return isHorizontal(fore) ? { face: fore, known: true } : CONVENTION_FORE
}

function deriveFloor(faces?: Faces): Face {
  return (Object.keys(faces ?? {}) as Face[]).find((d) => faces?.[d] === 'floor') ?? 'y-'
}

// Peel toward a horizontal exit face, else an aisle face. The roof is never a peel
// direction, and a face on the floor's axis loses to any other candidate because
// cargo cannot be peeled through what it rests on. Default exit is z-.
function deriveExit(faces: Faces | undefined, floor: Face): Exit {
  if (!faces) return DEFAULT_EXIT
  const pick = (kind: FaceKind): Face | undefined =>
    HORIZONTAL.find((d) => faces[d] === kind && d[0] !== floor[0]) ?? HORIZONTAL.find((d) => faces[d] === kind)
  const face = pick('exit') ?? pick('aisle')
  return face ? DIR_TO_EXIT[face] : DEFAULT_EXIT
}

const label = (id: string): string => id.replace(/-/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase())

function toBay(g: RawGrid, m: RawBayMarkup | undefined): Bay {
  const w = m?.w ?? g.w
  const l = m?.l ?? g.l
  const h = m?.h ?? g.h
  const faces = m?.faces
  const floor = deriveFloor(faces)
  const maxSize = m?.maxSize ?? g.maxSize
  const exits = faces ? HORIZONTAL.filter((d) => faces[d] === 'exit') : undefined
  const aisles = faces ? HORIZONTAL.filter((d) => faces[d] === 'aisle') : []
  return {
    id: g.id,
    name: m?.name ?? g.name,
    x: m?.x ?? g.x,
    y: m?.y ?? g.y,
    z: m?.z ?? g.z,
    w,
    l,
    h,
    scu: w * l * h,
    maxSize: maxSize ?? null,
    group: m?.group ?? g.group ?? 0,
    autoLoad: (m?.autoLoad ?? g.autoLoad) !== false,
    moduleId: m?.moduleId ?? g.moduleId ?? null,
    exit: deriveExit(faces, floor),
    floor,
    rot: m?.rot ?? [0, 0, 0],
    ...(exits ? { exits } : {}),
    ...(aisles.length > 0 ? { aisles } : {})
  }
}

// bays that exist only in the markup (no generated grid): need a full size to be usable
function markupOnlyBay(m: RawBayMarkup): Bay | null {
  if (m.w === undefined || m.l === undefined || m.h === undefined) return null
  return toBay({ id: m.id, name: label(m.id), x: 0, y: 0, z: 0, w: m.w, l: m.l, h: m.h, scu: m.w * m.l * m.h }, m)
}

// no grid known: one box-volume bay, 8 wide and 2 tall, long enough to hold the SCU
function fallbackHold(ship: string, scu: number): ShipHold {
  const w = 8
  const h = 2
  const l = Math.max(1, Math.ceil(scu / 16))
  const bay: Bay = {
    id: 'hold',
    name: 'Hold',
    x: 0,
    y: 0,
    z: 0,
    w,
    l,
    h,
    scu: w * l * h,
    maxSize: null,
    group: 0,
    autoLoad: true,
    moduleId: null,
    exit: DEFAULT_EXIT,
    floor: 'y-',
    rot: [0, 0, 0]
  }
  return { ship, totalScu: bay.scu, loadableScu: bay.scu, layout: 'fallback', anchored: false, bays: [bay], fore: CONVENTION_FORE }
}

/**
 * The cargo bays of a ship, merged from generated geometry and authored markup. Pure:
 * the markup travels in `data`. `ship` is the exact name from the ships list. Hidden
 * bays are dropped; reference-only bays (autoLoad false) are listed but not loadable.
 */
export function holdFor(shipName: string, data: HoldData, scuFallback: number): ShipHold {
  const grids = (data.grids as { ships: Record<string, RawShipGrids> }).ships[shipName]
  const markup = (data.faces as { gridFaces: RawShipMarkup[] }).gridFaces.find((s) => s.ship === shipName)
  const byId = new Map((markup?.bays ?? []).map((b) => [b.id, b]))

  const bays: Bay[] = []
  for (const g of grids?.grids ?? []) {
    const m = byId.get(g.id)
    if (!m?.hidden) bays.push(toBay(g, m))
  }
  const known = new Set((grids?.grids ?? []).map((g) => g.id))
  for (const m of markup?.bays ?? []) {
    if (known.has(m.id) || m.hidden) continue
    const bay = markupOnlyBay(m)
    if (bay) bays.push(bay)
  }

  if (bays.length === 0) return fallbackHold(shipName, scuFallback)
  return {
    ship: shipName,
    totalScu: bays.reduce((a, b) => a + b.scu, 0),
    loadableScu: bays.filter((b) => b.autoLoad).reduce((a, b) => a + b.scu, 0),
    layout: grids?.layout ?? 'sccargo',
    anchored: markup?.anchored === true,
    bays,
    fore: shipFore(markup)
  }
}
