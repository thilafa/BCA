// Celestial bodies (star, planets, moons, jump points) in the in-game system frame, derived at build time
// by scripts/fetch-bodies.mjs from starmap.space object containers. Pure and framework-free; the script
// imports this file directly, so keep it to erasable TypeScript syntax and type-only imports.
import type { Location, SystemId } from './reference'

export type BodyKind = 'star' | 'planet' | 'moon' | 'jumppoint'

export interface Body {
  id: string
  name: string
  system: SystemId
  kind: BodyKind
  /** id of the parent body (moon -> planet), else null */
  parent: string | null
  /** metres, system frame (star at the origin) */
  x: number
  y: number
  z: number
  radius: number
  /** true when the position was fitted from our outposts instead of read from the source */
  approx: boolean
}

/** one starmap.space object-container row (only the fields we read) */
export interface RawObjectContainer {
  item_id: number
  System: string
  ObjectContainer: string
  InternalName: string | null
  Type: string
  XCoord: number | null
  YCoord: number | null
  ZCoord: number | null
  BodyRadius: number | null
}

export interface ParentEntry {
  system: SystemId
  /** our name for the body; matches Location.body */
  name: string
  /** the starmap.space ObjectContainer name */
  source: string
  kind: 'planet' | 'moon'
  /** name of the parent planet, null for a planet */
  parent: string | null
}

export interface ParentTable {
  bodies: ParentEntry[]
  /** display names for jump points, keyed by the source ObjectContainer name */
  jumpPoints?: { system: SystemId; source: string; name: string }[]
}

export interface Point {
  x: number
  y: number
  z: number
}

export interface AxisTransform {
  /** output axis i takes source axis perm[i] */
  perm: [number, number, number]
  /** and multiplies it by sign[i] */
  sign: [number, number, number]
  /** then the result turns by this many degrees about z (the star), when the source frame is rotated */
  rotZDeg?: number
}

export const IDENTITY: AxisTransform = { perm: [0, 1, 2], sign: [1, 1, 1] }

/** 48 axis permutations with sign flips, identity first */
export function allTransforms(): AxisTransform[] {
  const perms: [number, number, number][] = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0]
  ]
  const out: AxisTransform[] = []
  for (const perm of perms) {
    for (let s = 0; s < 8; s++) {
      out.push({ perm, sign: [s & 1 ? -1 : 1, s & 2 ? -1 : 1, s & 4 ? -1 : 1] })
    }
  }
  return out
}

export function applyTransform(p: Point, t: AxisTransform): Point {
  const src = [p.x, p.y, p.z]
  const q = { x: t.sign[0] * src[t.perm[0]], y: t.sign[1] * src[t.perm[1]], z: t.sign[2] * src[t.perm[2]] }
  if (!t.rotZDeg) return q
  const a = (t.rotZDeg * Math.PI) / 180
  return { x: q.x * Math.cos(a) - q.y * Math.sin(a), y: q.x * Math.sin(a) + q.y * Math.cos(a), z: q.z }
}

/** Least-squares sphere through the points; null for fewer than 4 points or degenerate (e.g. coplanar) input. */
export function fitSphere(points: Point[]): (Point & { radius: number }) | null {
  const n = points.length
  if (n < 4) return null
  const m = { x: 0, y: 0, z: 0 }
  for (const p of points) {
    m.x += p.x / n
    m.y += p.y / n
    m.z += p.z / n
  }
  let scale = 0
  for (const p of points) scale = Math.max(scale, Math.hypot(p.x - m.x, p.y - m.y, p.z - m.z))
  if (!(scale > 0)) return null
  // |q|^2 = 2 q.c + d with q the centred, scaled point and d = r^2 - |c|^2: linear in (cx, cy, cz, d)
  const A: number[][] = Array.from({ length: 4 }, () => new Array<number>(5).fill(0))
  for (const p of points) {
    const q = [(p.x - m.x) / scale, (p.y - m.y) / scale, (p.z - m.z) / scale]
    const row = [2 * q[0], 2 * q[1], 2 * q[2], 1]
    const rhs = q[0] * q[0] + q[1] * q[1] + q[2] * q[2]
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) A[i][j] += row[i] * row[j]
      A[i][4] += row[i] * rhs
    }
  }
  for (let col = 0; col < 4; col++) {
    let piv = col
    for (let r = col + 1; r < 4; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r
    if (Math.abs(A[piv][col]) < 1e-9) return null
    ;[A[col], A[piv]] = [A[piv], A[col]]
    for (let r = 0; r < 4; r++) {
      if (r === col) continue
      const f = A[r][col] / A[col][col]
      for (let k = col; k < 5; k++) A[r][k] -= f * A[col][k]
    }
  }
  const sol = [0, 1, 2, 3].map((i) => A[i][4] / A[i][i])
  const r2 = sol[3] + sol[0] ** 2 + sol[1] ** 2 + sol[2] ** 2
  if (!(r2 > 0)) return null
  return { x: m.x + sol[0] * scale, y: m.y + sol[1] * scale, z: m.z + sol[2] * scale, radius: Math.sqrt(r2) * scale }
}

/** the z rotation that best turns the bodies onto their outposts (circular mean of the per-body angle) */
function estimateRotZ(bodies: Body[], locations: Location[]): number | null {
  let sin = 0
  let cos = 0
  for (const b of bodies) {
    const pts = outpostsOf(b, locations)
    if (pts.length === 0 || Math.hypot(b.x, b.y) === 0) continue
    const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length
    const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length
    const d = Math.atan2(cy, cx) - Math.atan2(b.y, b.x)
    sin += Math.sin(d)
    cos += Math.cos(d)
  }
  return sin === 0 && cos === 0 ? null : (Math.atan2(sin, cos) * 180) / Math.PI
}

const sameName = (a: string | null, b: string): boolean => a !== null && a.toLowerCase() === b.toLowerCase()

/** located outposts of a body: our locations (UEX, in-game frame) that name it */
function outpostsOf(b: { name: string; system: SystemId }, locations: Location[]): Point[] {
  const out: Point[] = []
  for (const l of locations) if (l.pos && l.system === b.system && sameName(l.body, b.name)) out.push(l.pos)
  return out
}

/**
 * Our locations are the reference frame. For each body that has located outposts, the outposts' mean distance
 * from the body centre must be within 2 x radius + 100 km.
 */
export function frameCheck(bodies: Body[], locations: Location[]): { bodyId: string; distM: number; ok: boolean }[] {
  const out: { bodyId: string; distM: number; ok: boolean }[] = []
  for (const b of bodies) {
    const pts = outpostsOf(b, locations)
    if (pts.length === 0) continue
    const distM = pts.reduce((s, p) => s + Math.hypot(p.x - b.x, p.y - b.y, p.z - b.z), 0) / pts.length
    out.push({ bodyId: b.id, distM, ok: distM <= 2 * b.radius + 100_000 })
  }
  return out
}

export const FRAME_PASS_RATE = 0.8

export interface SystemReport {
  system: SystemId
  transform: AxisTransform
  /** bodies with located outposts, and how many of them pass the frame check */
  checked: number
  passed: number
  /** null when nothing could be checked */
  passRate: number | null
  fromSource: number
  fallback: number
  /** parent-table bodies that were neither in the source nor fittable */
  omitted: string[]
}

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const SYSTEMS: readonly SystemId[] = ['stanton', 'pyro', 'nyx']
const num = (v: number | null | undefined): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

function rate(checks: { ok: boolean }[]): number | null {
  return checks.length === 0 ? null : checks.filter((c) => c.ok).length / checks.length
}

/** the full derivation, with a per-system report; deriveBodies returns just the bodies */
export function buildBodies(
  raw: RawObjectContainer[],
  parents: ParentTable,
  locations: Location[]
): { bodies: Body[]; reports: SystemReport[] } {
  const bodies: Body[] = []
  const reports: SystemReport[] = []
  for (const system of SYSTEMS) {
    const rows = raw.filter((r) => r.System.toLowerCase() === system)
    const table = parents.bodies.filter((e) => e.system === system)
    const idOf = (name: string): string => `${system}-${slug(name)}`
    const sourceBodies: Body[] = []
    for (const r of rows) {
      const base = { system, x: num(r.XCoord), y: num(r.YCoord), z: num(r.ZCoord), radius: num(r.BodyRadius), approx: false }
      if (r.Type === 'Star') {
        // the source's star row is not at the origin for Stanton, but every planet orbits (0, 0, 0)
        sourceBodies.push({ ...base, id: `${system}-star`, name: r.ObjectContainer, kind: 'star', parent: null, x: 0, y: 0, z: 0 })
      } else if (r.Type === 'Jumppoint') {
        const shown = parents.jumpPoints?.find((j) => j.system === system && j.source === r.ObjectContainer)
        const name = shown ? shown.name : r.ObjectContainer.replace(/_/g, ' ')
        sourceBodies.push({ ...base, id: idOf(name), name, kind: 'jumppoint', parent: null, radius: 0 })
      } else if (r.Type === 'Planet') {
        const e = table.find((t) => sameName(t.source, r.ObjectContainer))
        if (e) sourceBodies.push({ ...base, id: idOf(e.name), name: e.name, kind: e.kind, parent: e.parent ? idOf(e.parent) : null })
      }
    }

    // pick the axis transform that makes the source agree with our locations
    const checkOf = (t: AxisTransform): { ok: boolean }[] =>
      frameCheck(sourceBodies.map((b) => ({ ...b, ...applyTransform(b, t) })), locations)
    let transform = IDENTITY
    let passRate = rate(checkOf(IDENTITY))
    if (passRate !== null && passRate < FRAME_PASS_RATE) {
      const rot = estimateRotZ(sourceBodies, locations)
      const candidates = allTransforms()
      if (rot !== null) candidates.push({ ...IDENTITY, rotZDeg: rot })
      for (const t of candidates) {
        const r = rate(checkOf(t))
        if (r !== null && r > passRate) {
          transform = t
          passRate = r
        }
      }
    }
    const placed = sourceBodies.map((b) => ({ ...b, ...applyTransform(b, transform) }))
    const checks = frameCheck(placed, locations)

    // table bodies the source lacks: fit a sphere over our outposts, else omit
    const omitted: string[] = []
    const fallback: Body[] = []
    for (const e of table) {
      if (placed.some((b) => b.id === idOf(e.name))) continue
      const fit = fitSphere(outpostsOf(e, locations))
      if (!fit) {
        omitted.push(e.name)
        continue
      }
      fallback.push({
        id: idOf(e.name),
        name: e.name,
        system,
        kind: e.kind,
        parent: e.parent ? idOf(e.parent) : null,
        ...fit,
        approx: true
      })
    }

    bodies.push(...placed, ...fallback)
    reports.push({
      system,
      transform,
      checked: checks.length,
      passed: checks.filter((c) => c.ok).length,
      passRate: passRate === null ? null : rate(checks),
      fromSource: placed.length,
      fallback: fallback.length,
      omitted
    })
  }
  return { bodies, reports }
}

export function deriveBodies(raw: RawObjectContainer[], parents: ParentTable, locations: Location[]): Body[] {
  return buildBodies(raw, parents, locations).bodies
}
