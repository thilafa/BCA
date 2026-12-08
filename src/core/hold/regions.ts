import { BOX_DIMS } from './boxGeometry'
import { bayCtx, beats, holds, markSolo, probeFor, spans, touches, windowsOverlap, laneClash, type BayCtx, type Slot } from './frame'
import type { GridPlan } from './offGrid'
import { canInsert, inWay, makesSandwich } from './rules'
import { gridSteps, pinConcessions, seed, windowsOf } from './seeds'
import type { Bay, Concession, ConcessionKind, HoldEvent, PlanBox, PlanHoldOpts } from './types'

/**
 * One destination's cargo over the whole route: every objective and pickup leg delivered there, aboard or planned
 * (estimates included). Its boxes share one region (HC-R3).
 */
interface Group {
  key: string
  /** boxes still to place, in placing order */
  boxes: PlanBox[]
  /** SCU of every box of the group (seeded ones included) */
  volume: number
  /** SCU already at a fixed spot or a pin */
  seededVolume: number
  /** aboard window of the whole group [first load, last drop) */
  load: number
  drop: number
}

/** What a tier may break: flank pairs (the game bug), loading behind or under cargo aboard, the band rule (last resort). */
interface Tier {
  flank?: boolean
  dig?: boolean
  band?: boolean
}
const STRICT: Tier = {}
const FLANK: Tier = { flank: true }
const DIG: Tier = { flank: true, dig: true }
const ANYWHERE: Tier = { flank: true, dig: true, band: true }
const kindOf = (t: Tier): ConcessionKind | null => (t.dig ? 'dig' : t.flank ? 'flank' : null)

const keyOf = (b: PlanBox): string => b.dest ?? `drop:${b.dropIndex}`

/** the cross-axis side of a bay that opens onto an aisle or a side exit: +1 high side, -1 low side, 0 none (or both) */
function openSide(ctx: BayCtx): number {
  const open = new Set([...(ctx.bay.aisles ?? []), ...(ctx.bay.exits ?? [])])
  const hi = open.has(`${ctx.cross}+` as never)
  const lo = open.has(`${ctx.cross}-` as never)
  return hi === lo ? 0 : hi ? 1 : -1
}

/** gap between two bays' boxes in ship space, in cells (0 when they touch or overlap) */
function gap(a: Bay, b: Bay): number {
  const axis = (a0: number, a1: number, b0: number, b1: number): number => Math.max(0, b0 - a1, a0 - b1)
  const dx = axis(a.x, a.x + a.w, b.x, b.x + b.w)
  const dy = axis(a.y, a.y + a.h, b.y, b.y + b.h)
  const dz = axis(a.z, a.z + a.l, b.z, b.z + b.l)
  return Math.hypot(dx, dy, dz)
}

/**
 * The region planner (hold clusters spec §4): every destination gets one region, as few bays as possible, grown from
 * its boxes already aboard (fixed) or pinned; boxes aboard never move.
 *
 * - Groups are taken largest total SCU first, ties by key — never by route order (M7). First every group with boxes
 *   fixed or pinned grows inside the bays holding them; then every box still without a spot, group by group.
 * - Inside a group, boxes go in load order, biggest first within one load, so every stop shows each group as one
 *   block (big boxes of all pickups first would pack tighter, but leave a pickup's small boxes apart until later).
 * - Bands (HC-R4, HC-R11): in a bay sharing its room with other bays a box never shares depth rows (along the exit
 *   axis) with a box of another destination aboard at the same time. A bay alone in its room has no row or column rule
 *   (destinations there may share rows; only stacking on another destination's cargo is barred, by the support rule):
 *   its groups stay together by growth and contact, measured across the bay from the wall when it has no side opening.
 * - A box tries the bays already holding its group (most of it first); only when none has a spot does it open another
 *   bay: one that holds the group's remaining SCU (nearest the group, then the tightest), else the roomiest (nearest).
 * - In a bay: least growth of the group's extent along the band axis, touching its group, fewest boxes in its way
 *   toward the exit (other groups', and its own group's delivered at another stop) (delivery order as a tie-break, HC-R6), lowest, then the group's first box in a bay at
 *   the deep end (the exit end when the group leaves before every group aboard with it), later ones toward the exit;
 *   across, the side away from the aisle first.
 * - Strict first (no flank pair around an earlier delivery, no load behind or under cargo aboard), then flank, then
 *   dig; own bays before new bays at each. The band rule gives way only as the last resort. A box placed that way away
 *   from every box its group already has, and a clump of planned boxes apart from its group's clumps aboard (or, with
 *   none aboard in that bay, apart from its largest planned clump) is a separate group (HC-R5, HC-R10).
 */
export function placeInRegions(bays: Bay[], events: HoldEvent[], opts: Pick<PlanHoldOpts, 'fixed' | 'pins'>): GridPlan {
  const all = bays.map((b, i) => bayCtx(b, i))
  const loadable = all.filter((b) => b.bay.autoLoad)
  markSolo(loadable)
  const w = windowsOf(events, opts.fixed)
  const { boxOf, loadOf, dropOf } = w
  const { seeds, fixedAt } = seed(all, w, opts.fixed, opts.pins)
  const slots: Slot[] = seeds.map((s) => ({ ...s }))
  const byBox = new Map(slots.map((s) => [s.box.id, s]))
  const keyOfSlot = new Map<Slot, string>()
  for (const s of slots) keyOfSlot.set(s, keyOf(s.box))
  const slotKey = (s: Slot): string => keyOfSlot.get(s) ?? keyOf(s.box)

  // groups
  const groups = new Map<string, Group>()
  for (const b of boxOf.values()) {
    const key = keyOf(b)
    const g = groups.get(key) ?? groups.set(key, { key, boxes: [], volume: 0, seededVolume: 0, load: Infinity, drop: -Infinity }).get(key)!
    g.volume += b.size
    g.load = Math.min(g.load, loadOf(b.id))
    g.drop = Math.max(g.drop, dropOf(b.id))
    if (byBox.has(b.id)) g.seededVolume += b.size
    else g.boxes.push(b)
  }
  for (const g of groups.values()) g.boxes.sort((a, b) => loadOf(a.id) - loadOf(b.id) || b.size - a.size || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  // largest first whatever is aboard: the same order at every stop and for any route order (M7)
  const order = [...groups.values()].sort((a, b) => b.volume - a.volume || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  const overlaps = (a: Group, b: Group): boolean => a.load < b.drop && b.load < a.drop
  // leaves before every group aboard with it: its first box in a bay takes the exit end
  const leavesFirst = new Map([...groups.values()].map((g) => [g.key, [...groups.values()].every((o) => o === g || !overlaps(g, o) || g.drop < o.drop)]))

  const bandAxis = new Map(loadable.map((b) => [b.idx, b.solo && openSide(b) === 0 ? ('c' as const) : ('d' as const)]))
  const along = (bay: BayCtx, s: Slot): [number, number] => (bandAxis.get(bay.idx) === 'c' ? [s.c, s.c + s.cw] : [s.d, s.d + s.dl])
  // across key: the side away from the aisle first
  const acrossKey = (bay: BayCtx, s: Slot): number => {
    const side = openSide(bay)
    return side === -1 ? bay.cw - (s.c + s.cw) : s.c
  }

  const concessions: Concession[] = []
  const separate = new Set<string>()

  // slots by bay, kept as boxes are placed
  const inBayOf = new Map<number, Slot[]>(all.map((b) => [b.idx, []]))
  for (const s of slots) inBayOf.get(s.bay)!.push(s)
  const add = (s: Slot): void => {
    slots.push(s)
    inBayOf.get(s.bay)!.push(s)
  }

  type Found = { t: Slot; key: number[]; late: boolean }
  /**
   * Every legal resting spot for `probe` (group `g`) in `bay`, best first, before the tier checks (canInsert, flank),
   * with the row rule (`band`) or without it. A per-bay occupancy grid of the boxes aboard with the probe answers each
   * cell in constant time; a bay without the probe's volume free is skipped at once.
   */
  const candidates = (bay: BayCtx, probe: Slot, g: Group, band: boolean): { found: Found[]; rivals: Slot[]; aboardAtLoad: Slot[] } | null => {
    const dims = BOX_DIMS[probe.box.size]
    if (!dims) return null
    if (bay.bay.maxSize !== null && probe.box.size > bay.bay.maxSize) return null
    const inBay = inBayOf.get(bay.idx)!
    const rivals = inBay.filter((s) => windowsOverlap(s, probe))
    const { cw, dl, h } = bay
    const cells = new Int32Array(cw * dl * h)
    const at = (c: number, d: number, y: number): number => (y * dl + d) * cw + c
    let used = 0
    rivals.forEach((r, i) => {
      for (let y = r.y; y < r.y + r.h; y++)
        for (let d = r.d; d < r.d + r.dl; d++)
          for (let c = r.c; c < r.c + r.cw; c++) {
            cells[at(c, d, y)] = i + 1
            used++
          }
    })
    if (cw * dl * h - used < probe.box.size) return null
    const mine = inBay.filter((s) => slotKey(s) === g.key)
    // boxes whose order toward the exit counts: other destinations', and this one's delivered at another stop
    const ordered = rivals.filter((s) => slotKey(s) !== g.key || s.drop !== probe.drop)
    const aboardAtLoad = rivals.filter((r) => r.load < probe.load && r.drop > probe.load)
    // depth rows another destination uses while the probe is aboard (the row rule, HC-R4)
    const foreignRow = new Uint8Array(dl + 1)
    if (band) for (const r of rivals) if (slotKey(r) !== g.key) for (let d = r.d; d < r.d + r.dl; d++) foreignRow[d] = 1
    let lo = Infinity
    let hi = -Infinity
    for (const s of mine) {
      const [a, b] = along(bay, s)
      lo = Math.min(lo, a)
      hi = Math.max(hi, b)
    }
    const first = mine.length === 0
    const exitEnd = leavesFirst.get(g.key)!
    const cAxis = bandAxis.get(bay.idx) === 'c'
    const faces: Array<[number, number]> = dims.w === dims.l || bay.cross === 'y' ? [[dims.w, dims.l]] : [[dims.w, dims.l], [dims.l, dims.w]]
    const hf = dims.h
    const found: Found[] = []
    for (const [cwf, dlf] of faces)
      for (let c = 0; c + cwf <= cw; c++)
        for (let d = 0; d + dlf <= dl; d++) {
          let banned = false
          for (let dd = d; dd < d + dlf && !banned; dd++) banned = foreignRow[dd] === 1
          if (banned) continue
          for (let y = 0; y + hf <= h; y++) {
            // the footprint free from y up to the box's top
            let clash = false
            for (let yy = y; yy < y + hf && !clash; yy++)
              for (let dd = d; dd < d + dlf && !clash; dd++)
                for (let cc = c; cc < c + cwf && !clash; cc++) clash = cells[at(cc, dd, yy)] !== 0
            if (clash) continue
            const t: Slot = { ...probe, bay: bay.idx, c, d, y, cw: cwf, dl: dlf, h: hf }
            // resting on the floor, or every cell under it a box that carries it for its whole stay
            let held = true
            if (y > 0)
              for (let dd = d; dd < d + dlf && held; dd++)
                for (let cc = c; cc < c + cwf && held; cc++) {
                  const k = cells[at(cc, dd, y - 1)]!
                  const under = k ? rivals[k - 1]! : null
                  held = !!under && under.y + under.h === y && holds(under, t)
                }
            if (!held) continue
            // never under a box already aboard: what carried it has just left, so it would have hung in the air
            let hung = false
            if (y + hf < h)
              for (let dd = d; dd < d + dlf && !hung; dd++)
                for (let cc = c; cc < c + cwf && !hung; cc++) {
                  const k = cells[at(cc, dd, y + hf)]!
                  hung = k !== 0 && rivals[k - 1]!.load < t.load && rivals[k - 1]!.y === y + hf
                }
            if (hung) continue
            const [a, b] = along(bay, t)
            const growth = first ? 0 : Math.max(hi, b) - Math.min(lo, a) - (hi - lo)
            let contact = 0
            for (const r of mine) if (windowsOverlap(r, t) && touches(t, r)) contact = 1
            let inTheWay = 0
            for (const r of ordered) if (laneClash(t, r) && inWay(t, r)) inTheWay++
            const dir = cAxis ? -(d + dlf) : first ? (exitEnd ? d : -(d + dlf)) : d
            found.push({ t, key: [growth, first ? 0 : 1 - contact, inTheWay, y, dir, acrossKey(bay, t), cwf === dims.w ? 0 : 1], late: inTheWay > 0 })
            break
          }
        }
    found.sort((p, q) => (beats(p.key, q.key) ? -1 : beats(q.key, p.key) ? 1 : 0))
    return { found, rivals, aboardAtLoad }
  }

  /** the best spot of `candidates` a tier allows (no load behind or under cargo aboard, no flank pair) */
  const pick = (got: ReturnType<typeof candidates>, tier: Tier): { slot: Slot; late: boolean } | null => {
    if (!got) return null
    for (const { t, late } of got.found) {
      if (!tier.dig && !canInsert(got.aboardAtLoad, t)) continue
      if (!tier.flank && !tier.dig && makesSandwich(got.rivals, t)) continue
      return { slot: t, late }
    }
    return null
  }

  /** SCU of a bay free for `g` over its whole stay: rows (or columns) no other group's box uses while `g` is aboard */
  const freeFor = (bay: BayCtx, g: Group): number => {
    const cAxis = bandAxis.get(bay.idx) === 'c'
    const n = cAxis ? bay.cw : bay.dl
    const used = new Uint8Array(n)
    for (const s of slots) {
      if (s.bay !== bay.idx || slotKey(s) === g.key || !(s.load < g.drop && g.load < s.drop)) continue
      const [a, b] = along(bay, s)
      for (let i = a; i < b; i++) used[i] = 1
    }
    let free = 0
    for (let i = 0; i < n; i++) if (!used[i]) free++
    return free * (cAxis ? bay.dl : bay.cw) * bay.h
  }

  const unplaced = (g: Group): number => g.boxes.reduce((n, b) => (byBox.has(b.id) ? n : n + b.size), 0)
  /** places one box of `g`: in its own bays only (`ownOnly`), else anywhere by the region rules; false when it found no spot */
  const place = (g: Group, box: PlanBox, ownOnly: boolean): boolean => {
    const probe = probeFor(box, loadOf(box.id), dropOf(box.id))
    const volumeIn = new Map<number, number>()
    for (const s of slots) if (slotKey(s) === g.key) volumeIn.set(s.bay, (volumeIn.get(s.bay) ?? 0) + s.box.size)
    const own = loadable.filter((b) => volumeIn.has(b.idx)).sort((a, b) => volumeIn.get(b.idx)! - volumeIn.get(a.idx)! || a.idx - b.idx)
    const left = unplaced(g)
    // a group's first bay: a whole empty bay that holds it (the tightest), else a shared one, else the roomiest;
    // a later bay: the nearest that holds the rest (a band in a neighbouring bay), else the roomiest nearest
    const rank = (): BayCtx[] => {
      const fresh = loadable.filter((b) => !volumeIn.has(b.idx))
      const info = new Map(
        fresh.map((b) => {
          const free = freeFor(b, g)
          return [b.idx, { free, empty: free === b.cw * b.dl * b.h, dist: own.length ? Math.min(...own.map((o) => gap(o.bay, b.bay))) : 0 }]
        })
      )
      return fresh.sort((a, b) => {
        const x = info.get(a.idx)!
        const y = info.get(b.idx)!
        const fa = x.free >= left ? 0 : 1
        const fb = y.free >= left ? 0 : 1
        if (fa !== fb) return fa - fb
        if (x.dist !== y.dist) return x.dist - y.dist
        if (own.length === 0 && fa === 0 && x.empty !== y.empty) return x.empty ? -1 : 1
        if (x.free !== y.free) return fa === 0 ? x.free - y.free : y.free - x.free
        return a.idx - b.idx
      })
    }
    // the spots of a bay depend only on the row rule: computed once per bay for this box, then filtered per tier
    const cache = new Map<string, ReturnType<typeof candidates>>()
    const spotsIn = (bay: BayCtx, band: boolean): ReturnType<typeof candidates> => {
      const k = `${bay.idx}|${band}`
      if (!cache.has(k)) cache.set(k, candidates(bay, probe, g, band))
      return cache.get(k)!
    }
    const tryIn = (list: BayCtx[], tiers: Tier[]): { slot: Slot; tier: Tier; late: boolean } | null => {
      for (const tier of tiers)
        for (const bay of list) {
          // a bay alone in its room has no row rule (HC-R4)
          const got = pick(spotsIn(bay, !tier.band && !bay.solo), tier)
          if (got) return { ...got, tier }
        }
      return null
    }
    let others: BayCtx[] | null = null
    const rest = (): BayCtx[] => (others ??= rank())
    const got = ownOnly
      ? tryIn(own, [STRICT, FLANK])
      : (tryIn(own, [STRICT, FLANK]) ?? tryIn(rest(), [STRICT, FLANK]) ?? tryIn(own.concat(rest()), [DIG]) ?? tryIn(own.concat(rest()), [ANYWHERE]))
    if (!got) return false
    const { slot, tier: used, late } = got
    // the last resort apart from cargo its group already has: a separate group (not a group's first box, nor one
    // that only shares another destination's rows beside its own boxes)
    if (used.band && slots.some((s) => slotKey(s) === g.key) && !slots.some((s) => slotKey(s) === g.key && s.bay === slot.bay && windowsOverlap(s, slot) && touches(s, slot)))
      separate.add(box.id)
    add(slot)
    byBox.set(box.id, slot)
    keyOfSlot.set(slot, g.key)
    // out of delivery order is a tie-break here, still reported as a peel
    const kind = kindOf(used) ?? (late ? 'peel' : null)
    if (kind) concessions.push({ boxId: box.id, kind })
    return true
  }

  // 1: every group with boxes aboard (fixed) or pinned grows inside the bays holding them, before any group may take
  // rows next to them (HC-R7)
  const anchored = new Set(slots.map(slotKey))
  for (const g of order) if (anchored.has(g.key)) for (const box of g.boxes) place(g, box, true)
  // 2: everything else, largest group first
  for (const g of order) for (const box of g.boxes) if (!byBox.has(box.id)) place(g, box, false)

  // a second cluster of a group inside one bay, made of planned boxes only: a clump holding a box aboard or pinned is
  // the owner's (or an earlier plan's) and growing beside it is never a separate group (HC-R10); with no such clump,
  // the planned clumps other than the largest are
  const byGroupBay = new Map<string, Slot[]>()
  for (const s of slots) {
    const k = `${slotKey(s)}|${s.bay}`
    ;(byGroupBay.get(k) ?? byGroupBay.set(k, []).get(k)!).push(s)
  }
  for (const list of byGroupBay.values()) {
    if (list.length < 2) continue
    const parent = list.map((_, i) => i)
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)))
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) if (touches(list[i]!, list[j]!)) parent[find(i)] = find(j)
    const size = new Map<number, number>()
    const anchoredClump = new Set<number>()
    list.forEach((s, i) => {
      size.set(find(i), (size.get(find(i)) ?? 0) + s.box.size)
      if (s.fixed || s.pinned) anchoredClump.add(find(i))
    })
    if (size.size < 2) continue
    const main = anchoredClump.size > 0 ? null : [...size.entries()].sort((a, b) => b[1] - a[1])[0]![0]
    list.forEach((s, i) => {
      const clump = find(i)
      if (!anchoredClump.has(clump) && clump !== main) separate.add(s.box.id)
    })
  }

  pinConcessions(all, slots, concessions)
  return { steps: gridSteps(events, all, w, fixedAt, byBox, concessions, separate), slots }
}
