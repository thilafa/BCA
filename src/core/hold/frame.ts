// Adapted from SuperCargo (MIT) — src/shared/hold.ts (BayCtx, bayCtx, toPlacement, fromPlacement, slot predicates)
import { BOX_DIMS } from './boxGeometry'
import type { Bay, BoxPlacement, PlanBox } from './types'

export type Axis = 'x' | 'y' | 'z'

/** aboard window end of a box that never leaves */
export const NEVER = 1 << 29

/**
 * A bay seen in its own frame: d runs inward from the exit, c across, y up off the floor
 * face. Each maps to one bay axis, flipped when its face sits on the plus side, so any
 * exit/floor combination reduces to one algorithm. Stacks hug the low side of c (Bay
 * carries no wall/aisle faces, so the exit is the only way out).
 */
export interface BayCtx {
  idx: number
  bay: Bay
  cw: number
  dl: number
  h: number
  cross: Axis
  depth: Axis
  /** exit sits at the axis plus face */
  depthFlip: boolean
  up: Axis
  /** floor sits at the axis plus face, so up runs minus */
  upFlip: boolean
  /** alone in its hold group */
  solo: boolean
}

/** A box seated in a bay frame for its aboard window [load, drop). */
export interface Slot {
  box: PlanBox
  bay: number
  c: number
  d: number
  y: number
  cw: number
  dl: number
  h: number
  load: number
  drop: number
  /** delivery identity (PlanBox.dropIndex); -1 for an anchor */
  stop: number
  /** a fixed box with no load event: blocks all run, supports anything, no delivery order */
  anchor: boolean
  /** placed by hand or physically confirmed: physics binds it, zoning aesthetics don't */
  pinned?: boolean
  /** physically confirmed: never moves */
  fixed?: boolean
}

const axisLen = (b: Bay, a: Axis): number => (a === 'x' ? b.w : a === 'y' ? b.h : b.l)

export function bayCtx(bay: Bay, idx: number): BayCtx {
  let up = bay.floor[0] as Axis
  let upFlip = bay.floor[1] === '+'
  // exit through the floor axis can't carry a horizontal peel; keep the default deck
  if (bay.exit.axis === up) {
    up = 'y'
    upFlip = false
  }
  const depth = bay.exit.axis
  const cross = (['x', 'y', 'z'] as Axis[]).find((a) => a !== up && a !== depth)!
  return {
    idx,
    bay,
    cw: axisLen(bay, cross),
    dl: axisLen(bay, depth),
    h: axisLen(bay, up),
    cross,
    depth,
    depthFlip: bay.exit.dir === 1,
    up,
    upFlip,
    solo: false
  }
}

export function markSolo(bays: BayCtx[]): void {
  for (const b of bays) b.solo = !bays.some((o) => o !== b && o.bay.group === b.bay.group)
}

// bay frame (c,d,y) <-> bay axes (x,y,z): each writes one axis, flipped when its face sits on the plus side
export function toPlacement(b: BayCtx, s: Slot): BoxPlacement {
  const dims = BOX_DIMS[s.box.size]
  const pos = { x: 0, y: 0, z: 0 }
  const ext = { x: 0, y: 0, z: 0 }
  const put = (axis: Axis, at: number, size: number, flip: boolean): void => {
    pos[axis] = flip ? axisLen(b.bay, axis) - (at + size) : at
    ext[axis] = size
  }
  put(b.cross, s.c, s.cw, false)
  put(b.depth, s.d, s.dl, b.depthFlip)
  put(b.up, s.y, s.h, b.upFlip)
  return {
    boxId: s.box.id,
    bayId: b.bay.id,
    x: pos.x,
    y: pos.y,
    z: pos.z,
    w: ext.x,
    l: ext.z,
    h: ext.y,
    rotated: !!dims && ext.x !== dims.w
  }
}

export function fromPlacement(b: BayCtx, p: BoxPlacement, box: PlanBox, load: number, drop: number, anchor: boolean): Slot {
  const pos = { x: p.x, y: p.y, z: p.z }
  const ext = { x: p.w, y: p.h, z: p.l }
  const get = (axis: Axis, flip: boolean): { at: number; size: number } => ({
    at: flip ? axisLen(b.bay, axis) - (pos[axis] + ext[axis]) : pos[axis],
    size: ext[axis]
  })
  const c = get(b.cross, false)
  const d = get(b.depth, b.depthFlip)
  const y = get(b.up, b.upFlip)
  return {
    box,
    bay: b.idx,
    c: c.at,
    d: d.at,
    y: y.at,
    cw: c.size,
    dl: d.size,
    h: y.size,
    load,
    drop,
    stop: anchor ? -1 : box.dropIndex,
    anchor
  }
}

/** an empty probe for `box`, to be positioned by a spot search */
export const probeFor = (box: PlanBox, load: number, drop: number): Slot => ({
  box, bay: -1, c: 0, d: 0, y: 0, cw: 0, dl: 0, h: 0, load, drop, stop: box.dropIndex, anchor: false
})

export const spans = (a0: number, a1: number, b0: number, b1: number): boolean => a0 < b1 && b0 < a1
export const cellsClash = (a: Slot, b: Slot): boolean =>
  spans(a.c, a.c + a.cw, b.c, b.c + b.cw) && spans(a.d, a.d + a.dl, b.d, b.d + b.dl) && spans(a.y, a.y + a.h, b.y, b.y + b.h)
/** same across span and height: one blocks the other on the way to the exit */
export const laneClash = (a: Slot, b: Slot): boolean =>
  spans(a.c, a.c + a.cw, b.c, b.c + b.cw) && spans(a.y, a.y + a.h, b.y, b.y + b.h)
export const windowsOverlap = (a: Slot, b: Slot): boolean => a.load < b.drop && b.load < a.drop
export const containsWindow = (a: Slot, b: Slot): boolean => a.load <= b.load && a.drop >= b.drop
// one-bay holds share rows, not columns
export const sharesRow = (bay: BayCtx, t: Slot, r: Slot): boolean =>
  !r.anchor && r.stop !== t.stop && spans(t.d, t.d + t.dl, r.d, r.d + r.dl) && (!bay.solo || spans(t.c, t.c + t.cw, r.c, r.c + r.cw))

/** `under` can carry `t` for t's whole stay */
export const holds = (under: Slot, t: Slot): boolean =>
  under.anchor || ((under.stop === t.stop || !!under.pinned) && containsWindow(under, t) && under.box.size >= t.box.size)

export const touches = (a: Slot, b: Slot): boolean => {
  const oc = spans(a.c, a.c + a.cw, b.c, b.c + b.cw)
  const od = spans(a.d, a.d + a.dl, b.d, b.d + b.dl)
  const oy = spans(a.y, a.y + a.h, b.y, b.y + b.h)
  const tc = a.c + a.cw === b.c || b.c + b.cw === a.c
  const td = a.d + a.dl === b.d || b.d + b.dl === a.d
  const ty = a.y + a.h === b.y || b.y + b.h === a.y
  return (tc && od && oy) || (td && oc && oy) || (ty && oc && od)
}

/** lexicographic "a ranks before b" */
export const beats = (a: number[], b: number[]): boolean => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! < b[i]!
  return false
}
