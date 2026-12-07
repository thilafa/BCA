// FleetYards' cargo grids for a ship (api.fleetyards.net/v1/models/<slug>/loadout-preview `cargoGrids`, fetched at
// runtime by the PC and never committed) turned into a hologram entry for BCA's grids. Pure: no I/O.
//
// FleetYards gives each grid its centre (metres), a quaternion and its size along its own x, up and depth axes, in
// the holoLite model's frame (glTF: y up, metres, nose at -z). The steps:
// - convert: every grid to its world box; a grid whose up axis is not world y, or that is turned by anything but a
//   quarter turn about y, is tilted and skipped;
// - duplicates: a grid wholly inside another, or the same box listed twice, is left out (skipped);
// - overlap: two grids that still overlap (tilted ones included) make the ship unusable: a folded flight pose (Hull A
//   to C...) when the ship has a grid on its side or turned off the axes, a module swung into place; plain
//   overlapping grids otherwise (a capital ship's cargo room listing a medium grid that reaches into the large one);
// - match: BCA's main grids to FleetYards' by cell dimensions, under the one turn R (0, 90, 180 or 270 about y)
//   that takes BCA's grid data frame to the model frame, with an extra quarter turn per grid where its footprint
//   needs one. Identical grids, and R itself, are settled by agreement: the order of the grids along each axis,
//   the markup's wall and aisle sides (a wall faces out of the hold), and the names' side words (left/right,
//   front/rear, top/bottom, upper/lower).
// The entry keeps BCA's grid data frame as the scene (as the estimate does): the model is turned by -R and the
// placements are FleetYards' boxes turned the same way, so the FRONT and RAMP marks need nothing new; the bow is the
// data side R takes to the model's nose.
import { CELL_METRES, HOLO_SOURCE_ESTIMATE, parseHoloEntry, type GridPlacement, type HoloEntry, type Vec3 } from './holoCalibration'
import type { HoldData, HorizontalFace, ShipFore, ShipHold } from './types'

export const HOLO_SOURCE_FLEETYARDS = 'fleetyards'

/** One cargo grid as FleetYards lists it (only the fields BCA reads). */
export interface FleetyardsGrid {
  name: string
  port: string | null
  /** the grid's centre, metres */
  position: Vec3
  /** quaternion x, y, z, w */
  rotation: [number, number, number, number]
  /** metres along the grid's own x, up and depth axes */
  size: Vec3
  capacity: number | null
}

/** a FleetYards grid's box in the model frame (metres) */
export interface FleetyardsBox {
  name: string
  /** the name and port, lower case, for side words */
  label: string
  centre: Vec3
  min: Vec3
  max: Vec3
  extent: Vec3
  capacity: number | null
}

/** why FleetYards' grids cannot place a ship's grids */
export type FleetyardsUnusable = 'none' | 'tilted' | 'folded' | 'overlap' | 'no-match'

export interface FleetyardsMatch {
  /** BCA grid id */
  grid: string
  /** FleetYards grid name */
  fleetyards: string
}

export type FleetyardsHolo =
  | {
      status: 'ok'
      /** source `fleetyards`; placements for the matched grids only (a `seed` when some main grid has none) */
      entry: HoloEntry
      /** the bow in BCA's grid data frame that the placement implies; known when the data or the markup settles it */
      fore: ShipFore
      /** the markup authors a bow FleetYards' layout disagrees with (the markup's is kept) */
      conflict: boolean
      matched: FleetyardsMatch[]
      /** BCA main grids with no FleetYards grid: their placements come from the estimate */
      unmatchedGrids: string[]
      /** FleetYards grids no BCA main grid matches (secure holds, lifts, other sizes) */
      unmatchedFleetyards: string[]
      /** FleetYards grids left out: tilted, wholly inside another grid, or a duplicate */
      skipped: string[]
    }
  | { status: 'unusable'; reason: FleetyardsUnusable; skipped: string[] }

const MAX_GRIDS = 500
const MAX_NAME = 200
/** metres: no ship's grid sits or reaches this far on any axis (the largest hulls are about 250 m long) */
const MAX_METRES = 500
/** a grid's up axis within ~5° of world y, and its own x within ~5° of world x or z */
const ALIGNED = 0.996
/** a rotation matrix entry this far from 0 or ±1 means a grid turned off the axes (about 0.006°) */
const SQUARE = 1e-4
/** metres two boxes may share along every axis before they count as overlapping */
const OVERLAP = 0.05
/** metres a FleetYards extent may differ from BCA's cells */
const DIM_TOL = 0.1
/** order along an axis counts only past these separations (metres): BCA's data, FleetYards' boxes */
const ORDER_DATA = 0.6
const ORDER_MODEL = 0.3
/** a FleetYards grid this far (metres) from the matched grids' centre has an outward side */
const OUTWARD = 0.5
/**
 * R is known only when it beats every other turn by this much: two votes (orders, quarter turns, walls, side words),
 * never one, since one grid pair's order flips with a mirrored layout
 */
const MARGIN = 2
const PASSES = 6
/** at most this many FleetYards boxes are weighed by the matcher (its cost grows with their square), fitting ones first */
const MAX_MATCH_BOXES = 64
const TURNS = [0, 90, 180, 270] as const
type Turn = (typeof TURNS)[number]

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** a vector as an array, or as {x, y, z(, w)} */
function numbers(v: unknown, keys: readonly string[]): number[] | null {
  const list = Array.isArray(v) ? v : isRecord(v) ? keys.map((k) => v[k]) : null
  return list && list.length === keys.length && list.every(finite) ? (list as number[]) : null
}

/**
 * The top-level `cargoGrids` of a loadout-preview answer (or the list itself); a malformed grid, or one placed or sized
 * past MAX_METRES, is left out. Module hulls' grids (in their modules' own frames) are never read.
 */
export function parseFleetyardsGrids(raw: unknown): FleetyardsGrid[] {
  const list = Array.isArray(raw) ? raw : isRecord(raw) && Array.isArray(raw.cargoGrids) ? raw.cargoGrids : []
  const out: FleetyardsGrid[] = []
  for (const g of list.slice(0, MAX_GRIDS)) {
    if (!isRecord(g) || typeof g.name !== 'string' || g.name === '' || g.name.length > MAX_NAME) continue
    const position = numbers(g.position, ['x', 'y', 'z'])
    const rotation = numbers(g.rotation, ['x', 'y', 'z', 'w'])
    const size = numbers(g.size, ['x', 'y', 'z'])
    if (!position || !rotation || !size || size.some((s) => s <= 0) || rotation.every((q) => q === 0)) continue
    // an absurd place or size is a broken answer, never a grid
    if (position.some((v) => Math.abs(v) > MAX_METRES) || size.some((v) => v > MAX_METRES)) continue
    out.push({
      name: g.name,
      port: typeof g.port === 'string' && g.port.length <= MAX_NAME ? g.port : null,
      position: position as Vec3,
      rotation: rotation as FleetyardsGrid['rotation'],
      size: size as Vec3,
      capacity: finite(g.capacity) ? g.capacity : null
    })
  }
  return out
}

/** the rotation matrix of a quaternion (normalised), rows by world axis */
function matrix([x, y, z, w]: FleetyardsGrid['rotation']): number[][] {
  const n = Math.hypot(x, y, z, w)
  const [a, b, c, d] = [x / n, y / n, z / n, w / n]
  return [
    [1 - 2 * (b * b + c * c), 2 * (a * b - d * c), 2 * (a * c + d * b)],
    [2 * (a * b + d * c), 1 - 2 * (a * a + c * c), 2 * (b * c - d * a)],
    [2 * (a * c - d * b), 2 * (b * c + d * a), 1 - 2 * (a * a + b * b)]
  ]
}

/** Every grid's box in the model frame; a grid not upright and square to the axes is skipped as tilted. */
export function fleetyardsBoxes(grids: FleetyardsGrid[]): { boxes: FleetyardsBox[]; tilted: string[] } {
  const boxes: FleetyardsBox[] = []
  const tilted: string[] = []
  for (const g of grids) {
    const m = matrix(g.rotation)
    // own up on world y (either way up), own x on world x or z
    if (Math.abs(m[1]![1]!) < ALIGNED || Math.max(Math.abs(m[0]![0]!), Math.abs(m[2]![0]!)) < ALIGNED) {
      tilted.push(g.name)
      continue
    }
    const extent = [0, 1, 2].map((i) => [0, 1, 2].reduce((s, j) => s + Math.abs(m[i]![j]!) * g.size[j]!, 0)) as Vec3
    const min = [0, 1, 2].map((i) => g.position[i]! - extent[i]! / 2) as Vec3
    const max = [0, 1, 2].map((i) => g.position[i]! + extent[i]! / 2) as Vec3
    boxes.push({ name: g.name, label: `${g.name} ${g.port ?? ''}`.toLowerCase(), centre: [...g.position] as Vec3, min, max, extent, capacity: g.capacity })
  }
  return { boxes, tilted }
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

/** a grid as an oriented box: centre, own axes (unit, world frame) and half sizes less half the overlap allowance */
function oriented(g: FleetyardsGrid): { c: Vec3; u: Vec3[]; e: Vec3 } {
  const m = matrix(g.rotation)
  return {
    c: g.position,
    u: [0, 1, 2].map((j) => [m[0]![j]!, m[1]![j]!, m[2]![j]!] as Vec3),
    e: g.size.map((s) => Math.max(0, s / 2 - OVERLAP / 2)) as Vec3
  }
}

/** whether every corner of `a` lies inside `b`, give or take the overlap allowance */
function inside(a: FleetyardsGrid, b: FleetyardsGrid): boolean {
  const ma = matrix(a.rotation)
  const ob = oriented(b)
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const sz of [-1, 1]) {
        const local: Vec3 = [(sx * a.size[0]) / 2, (sy * a.size[1]) / 2, (sz * a.size[2]) / 2]
        const corner = [0, 1, 2].map((i) => a.position[i]! + dot(ma[i] as Vec3, local)) as Vec3
        const t: Vec3 = [corner[0] - ob.c[0], corner[1] - ob.c[1], corner[2] - ob.c[2]]
        if (ob.u.some((u, k) => Math.abs(dot(t, u)) > b.size[k]! / 2 + OVERLAP)) return false
      }
  return true
}

/**
 * The grids wholly inside another (the smaller one) or listed twice at the same place (the later one), by index:
 * they add nothing where they are and are left out before the overlap test.
 */
export function containedGrids(grids: FleetyardsGrid[]): Set<number> {
  const out = new Set<number>()
  for (let i = 0; i < grids.length; i++)
    for (let j = 0; j < grids.length; j++) {
      if (i === j || out.has(j)) continue
      // i inside j: drop i, unless they are the same box and i comes first (the later copy goes)
      if (inside(grids[i]!, grids[j]!) && !(i < j && inside(grids[j]!, grids[i]!))) {
        out.add(i)
        break
      }
    }
  return out
}

/** a grid lying on its side, or turned off the quarter-turn axes however little: a module swung into a flight pose */
function swung(g: FleetyardsGrid): boolean {
  const m = matrix(g.rotation)
  return Math.abs(m[1]![1]!) < ALIGNED || m.some((row) => row.some((v) => Math.min(Math.abs(v), Math.abs(Math.abs(v) - 1)) > SQUARE))
}

/**
 * The first two grids that overlap by more than a touch, tilted ones included (exact boxes, separating axes): none of
 * the ship's grids can be trusted where they are.
 */
export function overlappingGrids(grids: FleetyardsGrid[]): [string, string] | null {
  const boxes = grids.map(oriented)
  const apart = (a: ReturnType<typeof oriented>, b: ReturnType<typeof oriented>): boolean => {
    const t: Vec3 = [b.c[0] - a.c[0], b.c[1] - a.c[1], b.c[2] - a.c[2]]
    const axes: Vec3[] = [...a.u, ...b.u]
    for (const p of a.u) for (const q of b.u) axes.push(cross(p, q))
    return axes.some((n) => {
      const len = Math.hypot(...n)
      if (len < 1e-6) return false
      const ra = a.u.reduce((s, u, k) => s + a.e[k]! * Math.abs(dot(u, n)), 0)
      const rb = b.u.reduce((s, u, k) => s + b.e[k]! * Math.abs(dot(u, n)), 0)
      return Math.abs(dot(t, n)) >= ra + rb
    })
  }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (!apart(boxes[i]!, boxes[j]!)) return [grids[i]!.name, grids[j]!.name]
  return null
}

// ---- matching ----

type FaceKind = string
/** a BCA main grid as the matcher sees it (cells, data frame) */
interface MatchBay {
  id: string
  label: string
  /** data-frame centre, metres */
  centre: Vec3
  /** footprint along data x and z, metres */
  foot: [number, number]
  height: number
  /** the bay's own turn about y (degrees, a quarter-turn multiple) */
  turn: number
  /** wall sides (bay axes) whose opposite side is open (aisle or exit) */
  walls: HorizontalFace[]
}

const NORMAL: Record<HorizontalFace, Vec3> = { 'x+': [1, 0, 0], 'x-': [-1, 0, 0], 'z+': [0, 0, 1], 'z-': [0, 0, -1] }
const OPPOSITE: Record<HorizontalFace, HorizontalFace> = { 'x+': 'x-', 'x-': 'x+', 'z+': 'z-', 'z-': 'z+' }
const HORIZONTAL: HorizontalFace[] = ['x+', 'x-', 'z+', 'z-']
const DEG = Math.PI / 180

const norm360 = (d: number): number => ((Math.round(d) % 360) + 360) % 360

/** a turn about y by a quarter-turn multiple (three's convention: +90 takes x+ to z-) */
function turnY([x, y, z]: Vec3, deg: number): Vec3 {
  const c = Math.round(Math.cos(deg * DEG))
  const s = Math.round(Math.sin(deg * DEG))
  return [x * c + z * s + 0, y, -x * s + z * c + 0]
}

const SIDE_WORDS: Record<string, string> = { left: 'left', right: 'right', front: 'front', fore: 'front', rear: 'rear', back: 'rear', aft: 'rear', top: 'top', bottom: 'bottom', bot: 'bottom', upper: 'upper', lower: 'lower' }
const OPPOSITE_WORD: Record<string, string> = { left: 'right', right: 'left', front: 'rear', rear: 'front', top: 'bottom', bottom: 'top', upper: 'lower', lower: 'upper' }
// own keys only: a grid named after an Object member (constructor, toString) has no side word
const sideWords = (label: string): Set<string> => new Set(label.split(/[^a-z]+/).flatMap((w) => (Object.hasOwn(SIDE_WORDS, w) ? [SIDE_WORDS[w]!] : [])))

/** the markup's faces of each of a ship's bays (grid-faces.json), by bay id */
function markupFaces(ship: string, data: HoldData): Map<string, Partial<Record<string, FaceKind>>> {
  const ships = isRecord(data.faces) && Array.isArray(data.faces.gridFaces) ? (data.faces.gridFaces as unknown[]) : []
  const markup = ships.find((s) => isRecord(s) && s.ship === ship)
  const out = new Map<string, Partial<Record<string, FaceKind>>>()
  const bays = isRecord(markup) && Array.isArray(markup.bays) ? markup.bays : []
  for (const b of bays) if (isRecord(b) && typeof b.id === 'string' && isRecord(b.faces)) out.set(b.id, b.faces as Partial<Record<string, FaceKind>>)
  return out
}

/** BCA's main grids that can stand in a hologram: upright, turned by quarter turns only */
function matchBays(hold: ShipHold, faces: Map<string, Partial<Record<string, FaceKind>>>): MatchBay[] {
  const out: MatchBay[] = []
  for (const b of hold.bays) {
    if (!b.autoLoad || norm360(b.rot[0]) !== 0 || norm360(b.rot[2]) !== 0 || norm360(b.rot[1]) % 90 !== 0) continue
    const turn = norm360(b.rot[1])
    const f = faces.get(b.id) ?? {}
    const open = (side: HorizontalFace): boolean => f[side] === 'aisle' || f[side] === 'exit'
    out.push({
      id: b.id,
      label: `${b.id} ${b.name}`.toLowerCase(),
      centre: [(b.x + b.w / 2) * CELL_METRES, (b.y + b.h / 2) * CELL_METRES, (b.z + b.l / 2) * CELL_METRES],
      foot: turn % 180 === 0 ? [b.w * CELL_METRES, b.l * CELL_METRES] : [b.l * CELL_METRES, b.w * CELL_METRES],
      height: b.h * CELL_METRES,
      turn,
      walls: HORIZONTAL.filter((side) => f[side] === 'wall' && open(OPPOSITE[side]))
    })
  }
  return out
}

const near = (a: number, b: number): boolean => Math.abs(a - b) <= DIM_TOL

/** the extra quarter turn (0 or 90) that fits a bay's footprint, under R, on a FleetYards box; null when none does */
function fit(bay: MatchBay, box: FleetyardsBox, r: Turn): 0 | 90 | null {
  if (!near(bay.height, box.extent[1])) return null
  const [a, b] = r % 180 === 0 ? bay.foot : [bay.foot[1], bay.foot[0]]
  if (near(a, box.extent[0]) && near(b, box.extent[2])) return 0
  if (near(b, box.extent[0]) && near(a, box.extent[2])) return 90
  return null
}

interface Assignment {
  /** box index per bay, or -1 */
  box: number[]
  spin: (0 | 90)[]
}

interface Scored {
  r: Turn
  assignment: Assignment
  count: number
  score: number
}

const sign = (v: number): number => (v > 0 ? 1 : v < 0 ? -1 : 0)

function scoreOf(bays: MatchBay[], boxes: FleetyardsBox[], words: { bay: Set<string>[]; box: Set<string>[] }, r: Turn, a: Assignment): number {
  const pairs: number[] = []
  for (let i = 0; i < bays.length; i++) if (a.box[i]! >= 0) pairs.push(i)
  let s = 0
  const data = bays.map((b) => turnY(b.centre, r))
  // the order of the grids along each axis
  for (let p = 0; p < pairs.length; p++)
    for (let q = p + 1; q < pairs.length; q++) {
      const i = pairs[p]!
      const j = pairs[q]!
      const bi = boxes[a.box[i]!]!
      const bj = boxes[a.box[j]!]!
      for (let k = 0; k < 3; k++) {
        const db = data[i]![k]! - data[j]![k]!
        const dm = bi.centre[k]! - bj.centre[k]!
        if (Math.abs(db) > ORDER_DATA && Math.abs(dm) > ORDER_MODEL && sign(db) !== sign(dm)) s++
      }
    }
  // a grid turned across its data layout
  for (const i of pairs) if (a.spin[i] === 90) s++
  // a wall faces out of the hold
  const centroid = [0, 1, 2].map((k) => pairs.reduce((t, i) => t + boxes[a.box[i]!]!.centre[k]!, 0) / Math.max(1, pairs.length))
  for (const i of pairs) {
    const box = boxes[a.box[i]!]!
    for (const wall of bays[i]!.walls) {
      const n = turnY(NORMAL[wall], bays[i]!.turn + a.spin[i]! + r)
      const k = n[0] !== 0 ? 0 : 2
      const out = box.centre[k]! - centroid[k]!
      if (Math.abs(out) > OUTWARD && sign(out) !== sign(n[k]!)) s++
    }
  }
  // side words that contradict each other
  for (const i of pairs) {
    const mine = words.bay[i]!
    const theirs = words.box[a.box[i]!]!
    for (const w of mine) if (theirs.has(OPPOSITE_WORD[w]!) && !theirs.has(w)) s++
  }
  return s
}

const countOf = (a: Assignment): number => a.box.filter((b) => b >= 0).length
const better = (a: { count: number; score: number }, b: { count: number; score: number }): boolean => a.count > b.count || (a.count === b.count && a.score < b.score)

function assign(bays: MatchBay[], boxes: FleetyardsBox[], words: { bay: Set<string>[]; box: Set<string>[] }, r: Turn): Scored {
  const fits = bays.map((b) => boxes.map((x) => fit(b, x, r)))
  // first guess: both lists in order (z, then x, then y), each bay taking the first free box that fits
  const key = (v: Vec3): [number, number, number] => [v[2], v[0], v[1]]
  const cmp = (u: Vec3, v: Vec3): number => {
    const [a, b] = [key(u), key(v)]
    return a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
  }
  const data = bays.map((b) => turnY(b.centre, r))
  const bayOrder = bays.map((_, i) => i).sort((i, j) => cmp(data[i]!, data[j]!))
  const boxOrder = boxes.map((_, i) => i).sort((i, j) => cmp(boxes[i]!.centre, boxes[j]!.centre))
  const a: Assignment = { box: bays.map(() => -1), spin: bays.map(() => 0) }
  const taken = new Set<number>()
  for (const i of bayOrder) {
    const j = boxOrder.find((x) => !taken.has(x) && fits[i]![x] !== null)
    if (j === undefined) continue
    a.box[i] = j
    a.spin[i] = fits[i]![j]!
    taken.add(j)
  }
  let best = { count: countOf(a), score: scoreOf(bays, boxes, words, r, a) }
  const trial = (next: Assignment): boolean => {
    const got = { count: countOf(next), score: scoreOf(bays, boxes, words, r, next) }
    if (!better(got, best)) return false
    best = got
    a.box = next.box
    a.spin = next.spin
    return true
  }
  // then swaps and moves while they agree better
  for (let pass = 0; pass < PASSES; pass++) {
    let changed = false
    for (let i = 0; i < bays.length; i++) {
      for (let j = i + 1; j < bays.length; j++) {
        const [bi, bj] = [a.box[i]!, a.box[j]!]
        if (bi < 0 && bj < 0) continue
        const si = bj >= 0 ? fits[i]![bj] : null
        const sj = bi >= 0 ? fits[j]![bi] : null
        if ((bj >= 0 && si === null) || (bi >= 0 && sj === null)) continue
        const box = [...a.box]
        const spin = [...a.spin]
        box[i] = bj
        box[j] = bi
        spin[i] = si ?? 0
        spin[j] = sj ?? 0
        if (trial({ box, spin })) changed = true
      }
      const used = new Set(a.box.filter((x) => x >= 0))
      for (let x = 0; x < boxes.length; x++) {
        if (used.has(x) || fits[i]![x] === null) continue
        const box = [...a.box]
        const spin = [...a.spin]
        box[i] = x
        spin[i] = fits[i]![x]!
        if (trial({ box, spin })) {
          changed = true
          break
        }
      }
    }
    if (!changed) break
  }
  return { r, assignment: a, ...best }
}

/** the data side R takes to the model's nose (-z) */
function foreOf(r: Turn): HorizontalFace {
  return HORIZONTAL.find((side) => {
    const n = turnY(NORMAL[side], r)
    return n[0] === 0 && n[2] === -1
  })!
}

/** the turn that takes a data side to the model's nose */
const turnFor = (fore: HorizontalFace): Turn => TURNS.find((r) => foreOf(r) === fore)!

/** mm: placements never carry float noise */
const mm = (v: number): number => Math.round(v * 1000) / 1000 + 0

/**
 * The hologram FleetYards' grids give one of BCA's ships: `hold` is its ShipHold (holdFor), `data` the reference
 * grid data (for the markup's faces), `grids` the parsed `cargoGrids`.
 */
export function fleetyardsHolo(slug: string, hold: ShipHold, data: HoldData, all: FleetyardsGrid[]): FleetyardsHolo {
  if (all.length === 0) return { status: 'unusable', reason: 'none', skipped: [] }
  // a grid inside another, or listed twice, adds nothing: left out before the overlap test
  const contained = containedGrids(all)
  const grids = all.filter((_, i) => !contained.has(i))
  const { boxes, tilted } = fleetyardsBoxes(grids)
  const skipped = [...tilted, ...all.filter((_, i) => contained.has(i)).map((g) => g.name)]
  // a ship BCA has no grid data for has only a stand-in bay: nothing real to place
  if (hold.layout === 'fallback') return { status: 'unusable', reason: 'no-match', skipped }
  // a partial intersection: a folded flight pose when some grid is swung (on its side or off the axes), else plain
  // overlapping grids
  if (overlappingGrids(grids)) return { status: 'unusable', reason: grids.some(swung) ? 'folded' : 'overlap', skipped }
  if (boxes.length === 0) return { status: 'unusable', reason: 'tilted', skipped }

  const bays = matchBays(hold, markupFaces(hold.ship, data))
  // only a box some main grid fits can ever be matched; at most MAX_MATCH_BOXES of those are weighed
  const considered = boxes.filter((box) => bays.some((b) => fit(b, box, 0) !== null || fit(b, box, 90) !== null)).slice(0, MAX_MATCH_BOXES)
  const words = { bay: bays.map((b) => sideWords(b.label)), box: considered.map((b) => sideWords(b.label)) }
  const tries = TURNS.map((r) => assign(bays, considered, words, r))
  const ranked = [...tries].sort((x, y) => (better(x, y) ? -1 : better(y, x) ? 1 : 0))
  const top = ranked[0]!
  if (top.count === 0) return { status: 'unusable', reason: 'no-match', skipped }

  // R is known when it beats every other turn by MARGIN; the markup's bow, when authored, wins. Unknown, the best
  // turn still places the grids (a tie goes to no turn): its bow is the unsettled FRONT's direction while that hull is drawn
  const known = tries.every((t) => t === top || t.count < top.count || t.score >= top.score + MARGIN)
  const markup = hold.fore?.known ? hold.fore.face : null
  const tied = tries.filter((t) => t.count === top.count && t.score === top.score)
  const chosen = markup ? tries.find((t) => t.r === turnFor(markup))! : known ? top : (tied.find((t) => t.r === 0) ?? tied[0]!)
  const conflict = markup !== null && known && top.r !== chosen.r

  if (chosen.count === 0) return { status: 'unusable', reason: 'no-match', skipped }

  const r = chosen.r
  const placements: Record<string, GridPlacement> = {}
  const matched: FleetyardsMatch[] = []
  bays.forEach((bay, i) => {
    const x = chosen.assignment.box[i]!
    if (x < 0) return
    const box = considered[x]!
    const at = turnY(box.centre, -r)
    placements[bay.id] = { x: mm(at[0]), y: mm(box.min[1]), z: mm(at[2]), rotY: chosen.assignment.spin[i]! }
    matched.push({ grid: bay.id, fleetyards: box.name })
  })
  const usedBoxes = new Set(chosen.assignment.box.filter((x) => x >= 0).map((x) => considered[x]!))
  const unmatchedGrids = hold.bays.filter((b) => b.autoLoad && !placements[b.id]).map((b) => b.id)
  // the model turned by -R, within (-180, 180]
  const modelTurn = r === 90 ? -90 : r === 270 ? 90 : r
  const entry: HoloEntry = {
    slug,
    verified: false,
    model: { scale: 1, rotation: [0, modelTurn, 0], offset: [0, 0, 0] },
    grids: placements,
    source: HOLO_SOURCE_FLEETYARDS,
    // the grids FleetYards does not place are estimated where the model is loaded
    ...(unmatchedGrids.length > 0 ? { seed: true as const } : {})
  }
  return {
    status: 'ok',
    entry,
    fore: { face: foreOf(r), known: markup !== null || known },
    conflict,
    matched,
    unmatchedGrids,
    unmatchedFleetyards: boxes.filter((b) => !usedBoxes.has(b)).map((b) => b.name),
    skipped
  }
}

// ---- what the PC serves (GET /holo/grids/<ship>.json) ----

/** A ship's FleetYards grids as the PC serves them to every client. */
export interface FleetyardsGridsView {
  /** `unavailable`: FleetYards could not be reached and nothing is cached */
  status: 'ok' | 'unusable' | 'unavailable'
  reason: FleetyardsUnusable | 'unavailable' | null
  /** FleetYards' game data version (its default build), when it said */
  gameVersion: string | null
  /** when the PC fetched the grids (ISO) */
  fetchedAt: string | null
  /** the entry the grids make (`ok` only), its gameVersion set */
  entry: HoloEntry | null
  /** the bow the placement implies (`ok` only) */
  fore: ShipFore | null
  conflict: boolean
  matched: FleetyardsMatch[]
  unmatchedGrids: string[]
  unmatchedFleetyards: string[]
  skipped: string[]
}

/** The view of a conversion (null: the grids could not be had), with the fetch's facts. */
export function fleetyardsView(result: FleetyardsHolo | null, meta: { gameVersion: string | null; fetchedAt: string | null }): FleetyardsGridsView {
  const base = { gameVersion: meta.gameVersion, fetchedAt: meta.fetchedAt, entry: null, fore: null, conflict: false, matched: [], unmatchedGrids: [], unmatchedFleetyards: [], skipped: [] }
  if (!result) return { ...base, status: 'unavailable', reason: 'unavailable' }
  if (result.status === 'unusable') return { ...base, status: 'unusable', reason: result.reason, skipped: result.skipped }
  const { status: _status, entry, ...rest } = result
  return { ...base, ...rest, status: 'ok', reason: null, entry: meta.gameVersion ? { ...entry, gameVersion: meta.gameVersion } : entry }
}

const REASONS: readonly string[] = ['none', 'tilted', 'folded', 'overlap', 'no-match', 'unavailable']
const MAX_LIST = 200
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s.length <= MAX_NAME).slice(0, MAX_LIST) : [])
const shortString = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length <= 64 ? v : null)

/** The PC's answer, checked field by field (the client's side); null when it is not one. */
export function parseFleetyardsView(raw: unknown): FleetyardsGridsView | null {
  if (!isRecord(raw) || (raw.status !== 'ok' && raw.status !== 'unusable' && raw.status !== 'unavailable')) return null
  const reason = typeof raw.reason === 'string' && REASONS.includes(raw.reason) ? (raw.reason as FleetyardsGridsView['reason']) : null
  const gameVersion = shortString(raw.gameVersion)
  let entry: HoloEntry | null = null
  let fore: ShipFore | null = null
  if (raw.status === 'ok') {
    entry = parseHoloEntry(raw.entry)
    const f = raw.fore
    if (isRecord(f) && (HORIZONTAL as unknown[]).includes(f.face) && typeof f.known === 'boolean') fore = { face: f.face as HorizontalFace, known: f.known }
    if (!entry || entry.source !== HOLO_SOURCE_FLEETYARDS || !fore) return null
    if (isRecord(raw.entry) && raw.entry.seed === true) entry.seed = true
    if (gameVersion) entry.gameVersion = gameVersion
  }
  const matched = Array.isArray(raw.matched)
    ? raw.matched.filter((m): m is FleetyardsMatch => isRecord(m) && typeof m.grid === 'string' && typeof m.fleetyards === 'string').slice(0, MAX_LIST)
    : []
  return {
    status: raw.status,
    reason,
    gameVersion,
    fetchedAt: shortString(raw.fetchedAt),
    entry,
    fore,
    conflict: raw.conflict === true,
    matched: matched.map((m) => ({ grid: m.grid, fleetyards: m.fleetyards })),
    unmatchedGrids: strings(raw.unmatchedGrids),
    unmatchedFleetyards: strings(raw.unmatchedFleetyards),
    skipped: strings(raw.skipped)
  }
}

/** The Hold view's muted note when FleetYards' layout puts the bow where the grid markup does not (`conflict`). */
export const FLEETYARDS_BOW_CONFLICT = 'FLEETYARDS BOW DIFFERS FROM THE GRID MARKUP · MARKUP KEPT'

/** Why FleetYards' grids are not placing a ship's grids, as the Hold view says it (muted). */
export const FLEETYARDS_NOT_USED: Record<NonNullable<FleetyardsGridsView['reason']>, string> = {
  unavailable: 'FLEETYARDS GRIDS NOT USED · FLEETYARDS UNREACHABLE',
  none: 'FLEETYARDS GRIDS NOT USED · NONE LISTED FOR THIS SHIP',
  tilted: 'FLEETYARDS GRIDS NOT USED · TILTED',
  folded: 'FLEETYARDS GRIDS NOT USED · MODEL IN FOLDED FLIGHT POSE',
  overlap: 'FLEETYARDS GRIDS NOT USED · OVERLAPPING GRIDS',
  'no-match': 'FLEETYARDS GRIDS NOT USED · NO GRID MATCHES'
}

/** a hull's model turned by a quarter turn about y (give or take this many degrees) has a nose on a data side */
const NOSE_TOLERANCE = 0.5

/**
 * The data side a drawn hull's nose points at: its model turned about y alone, by a quarter-turn multiple (the nose is
 * at the model's -z, HF-R8); null when it is turned any other way.
 */
export function holoNose(entry: HoloEntry): HorizontalFace | null {
  const [rx, ry, rz] = entry.model.rotation
  const quarter = Math.round(ry / 90) * 90
  const off = (d: number): number => Math.abs(d - Math.round(d / 360) * 360)
  if (off(rx) > NOSE_TOLERANCE || off(rz) > NOSE_TOLERANCE || Math.abs(ry - quarter) > NOSE_TOLERANCE) return null
  const n = turnY([0, 0, -1], quarter)
  return HORIZONTAL.find((side) => NORMAL[side][0] === n[0] && NORMAL[side][2] === n[2])!
}

const withFore = (hold: ShipHold, fore: ShipFore): ShipHold => (hold.fore?.face === fore.face && hold.fore.known === fore.known ? hold : { ...hold, fore })

/**
 * The hold with the bow FleetYards' grids imply (HF-R15), never against the hull drawn. The markup's own bow always
 * stands. While FleetYards' entry is the hologram drawn, the bow is the side its turn takes to the model's nose, known
 * or not. While a hull calibrated by hand or by the user is drawn, FleetYards' known bow counts only where that hull's
 * nose agrees; otherwise the unsettled FRONT points at the hull's nose, or at FleetYards' bow when the hull is turned off
 * the quarter turns. Otherwise (hologram off, an estimate) FleetYards' bow counts when it is known.
 */
export function withFleetyardsFore(hold: ShipHold, view: FleetyardsGridsView | null, drawn: HoloEntry | null): ShipHold {
  const fy = view?.status === 'ok' ? view.fore : null
  if (drawn?.source === HOLO_SOURCE_FLEETYARDS) return fy ? withFore(hold, fy) : hold
  if (hold.fore?.known) return hold
  if (drawn && !drawn.seed && drawn.source !== HOLO_SOURCE_ESTIMATE) {
    const nose = holoNose(drawn)
    if (fy?.known && nose === fy.face) return withFore(hold, fy)
    const face = nose ?? fy?.face ?? hold.fore?.face
    return face ? withFore(hold, { face, known: false }) : hold
  }
  return fy?.known ? withFore(hold, fy) : hold
}
