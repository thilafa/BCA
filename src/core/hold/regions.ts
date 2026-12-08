import { BOX_DIMS } from './boxGeometry'
import { bayCtx, beats, cellsClash, holds, markSolo, probeFor, spans, touches, windowsOverlap, laneClash, type BayCtx, type Slot } from './frame'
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
 * - Bands (HC-R4): in a bay sharing its room with other bays a box never shares depth rows (along the exit axis) with a
 *   box of another destination aboard at the same time; in a bay alone in its room without a side opening, it never
 *   shares across columns instead, so every destination reaches the door.
 * - A box tries the bays already holding its group (most of it first); only when none has a spot does it open another
 *   bay: one that holds the group's remaining SCU (nearest the group, then the tightest), else the roomiest (nearest).
 * - In a bay: least growth of the group's extent along the band axis, touching its group, fewest boxes of other groups
 *   in its way toward the exit (delivery order as a tie-break, HC-R6), lowest, then the group's first box in a bay at
 *   the deep end (the exit end when the group leaves before every group aboard with it), later ones toward the exit;
 *   across, the side away from the aisle first.
 * - Strict first (no flank pair around an earlier delivery, no load behind or under cargo aboard), then flank, then
 *   dig; own bays before new bays at each. The band rule gives way only as the last resort. A box placed that way away
 *   from every box its group already has, and a box outside its group's main cluster in a bay, is a separate group
 *   (HC-R5).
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

  /** the best legal spot for `probe` (group `g`) in `bay` under `tier`, or null */
  const bestIn = (bay: BayCtx, probe: Slot, g: Group, tier: Tier): { slot: Slot; late: boolean } | null => {
    const dims = BOX_DIMS[probe.box.size]
    if (!dims) return null
    if (bay.bay.maxSize !== null && probe.box.size > bay.bay.maxSize) return null
    const inBay = slots.filter((s) => s.bay === bay.idx)
    const rivals = inBay.filter((s) => windowsOverlap(s, probe))
    const mine = inBay.filter((s) => slotKey(s) === g.key)
    const foreign = rivals.filter((s) => slotKey(s) !== g.key)
    const aboardAtLoad = rivals.filter((r) => r.load < probe.load && r.drop > probe.load)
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
    const found: Array<{ t: Slot; key: number[]; late: boolean }> = []
    for (const [cwf, dlf] of faces)
      for (let c = 0; c + cwf <= bay.cw; c++)
        for (let d = 0; d + dlf <= bay.dl; d++) {
          const t: Slot = { ...probe, bay: bay.idx, c, d, y: 0, cw: cwf, dl: dlf, h: dims.h }
          // the band rule does not depend on the height; a bay alone in its room shares rows and columns (HC-R4)
          if (!tier.band && !cAxis && foreign.some((r) => spans(d, d + dlf, r.d, r.d + r.dl))) continue
          const tops = new Set<number>([0])
          for (const r of rivals) if (spans(c, c + cwf, r.c, r.c + r.cw) && spans(d, d + dlf, r.d, r.d + r.dl)) tops.add(r.y + r.h)
          for (const y of [...tops].sort((a, b) => a - b)) {
            if (y + dims.h > bay.h) break
            t.y = y
            if (rivals.some((r) => cellsClash(t, r))) continue
            // never under a box already aboard: what carried it has just left, so it would have hung in the air
            if (rivals.some((r) => r.load < t.load && r.y === y + dims.h && spans(c, c + cwf, r.c, r.c + r.cw) && spans(d, d + dlf, r.d, r.d + r.dl))) continue
            if (y > 0) {
              let held = true
              for (let dc = 0; dc < cwf && held; dc++)
                for (let dd = 0; dd < dlf && held; dd++) {
                  const under = rivals.find((r) => r.y + r.h === y && c + dc >= r.c && c + dc < r.c + r.cw && d + dd >= r.d && d + dd < r.d + r.dl)
                  held = !!under && holds(under, t)
                }
              if (!held) continue
            }
            const [a, b] = along(bay, t)
            const growth = first ? 0 : Math.max(hi, b) - Math.min(lo, a) - (hi - lo)
            let contact = 0
            for (const r of mine) if (windowsOverlap(r, t) && touches(t, r)) contact = 1
            let inTheWay = 0
            for (const r of foreign) if (laneClash(t, r) && inWay(t, r)) inTheWay++
            const dir = cAxis ? -(d + dlf) : first ? (exitEnd ? d : -(d + dlf)) : d
            found.push({ t: { ...t }, key: [growth, first ? 0 : 1 - contact, inTheWay, y, dir, acrossKey(bay, t), cwf === dims.w ? 0 : 1], late: inTheWay > 0 })
            break
          }
        }
    found.sort((p, q) => (beats(p.key, q.key) ? -1 : beats(q.key, p.key) ? 1 : 0))
    for (const { t, late } of found) {
      if (!tier.dig && !canInsert(aboardAtLoad, t)) continue
      if (!tier.flank && !tier.dig && makesSandwich(rivals, t)) continue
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
    const tryIn = (list: BayCtx[], tiers: Tier[]): { slot: Slot; tier: Tier; late: boolean } | null => {
      for (const tier of tiers)
        for (const bay of list) {
          const got = bestIn(bay, probe, g, tier)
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
    slots.push(slot)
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

  // a second cluster of a group inside one bay: the boxes outside its largest cluster there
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
    list.forEach((s, i) => size.set(find(i), (size.get(find(i)) ?? 0) + s.box.size))
    if (size.size < 2) continue
    const main = [...size.entries()].sort((a, b) => b[1] - a[1])[0]![0]
    list.forEach((s, i) => {
      if (find(i) !== main && !s.fixed && !s.pinned) separate.add(s.box.id)
    })
  }

  pinConcessions(all, slots, concessions)
  return { steps: gridSteps(events, all, w, fixedAt, byBox, concessions, separate), slots }
}
