// Adapted from SuperCargo (MIT) — src/shared/hold.ts (findSpot, bestFace, scanSpot)
import { BOX_DIMS } from './boxGeometry'
import { beats, cellsClash, containsWindow, laneClash, sharesRow, spans, touches, type BayCtx, type Slot } from './frame'
import { canInsert, fits, inWay, makesSandwich, type Relax } from './rules'

export interface Spot {
  slot: Slot
  key: number[]
}

const tooBig = (bay: BayCtx, size: number): boolean => bay.bay.maxSize !== null && size > bay.bay.maxSize

// lowest legal resting spot for one box in one bay and one orientation, best-ranked, or null
function findSpot(
  bay: BayCtx,
  rivals: Slot[],
  probe: Slot,
  cwf: number,
  dlf: number,
  hf: number,
  relax: Relax,
  zone: number,
  deep: boolean
): Spot | null {
  let best: Slot | null = null
  let bestKey: number[] = new Array(8).fill(Infinity)
  if (tooBig(bay, probe.box.size)) return null
  const aboardAtLoad = rivals.filter((r) => r.load < probe.load && r.drop > probe.load)
  for (let c = 0; c + cwf <= bay.cw; c++) {
    for (let d = 0; d + dlf <= bay.dl; d++) {
      const t: Slot = { ...probe, bay: bay.idx, c, d, y: 0, cw: cwf, dl: dlf, h: hf }
      const tops = new Set<number>([0])
      for (const r of rivals) if (spans(c, c + cwf, r.c, r.c + r.cw) && spans(d, d + dlf, r.d, r.d + r.dl)) tops.add(r.y + r.h)
      for (const y of [...tops].sort((a, b) => a - b)) {
        if (y + hf > bay.h) break
        t.y = y
        if (rivals.some((r) => cellsClash(t, r))) continue
        if (y > 0) {
          // only rests on its own stop's boxes (or anchors) for the whole window, never a smaller one
          let held = true
          for (let dc = 0; dc < cwf && held; dc++)
            for (let dd = 0; dd < dlf && held; dd++) {
              const under = rivals.find(
                (r) => r.y + r.h === y && c + dc >= r.c && c + dc < r.c + r.cw && d + dd >= r.d && d + dd < r.d + r.dl
              )
              if (!under || !(under.anchor || (under.stop === t.stop && containsWindow(under, t) && under.box.size >= t.box.size)))
                held = false
            }
          if (!held) continue
        }
        // pinned or not, a shared row outranks a dig concession
        let ok = !rivals.some((r) => sharesRow(bay, t, r))
        // earlier drop nearer the exit
        if (ok && !relax.peel) ok = !rivals.some((r) => laneClash(t, r) && inWay(t, r))
        if (ok && !relax.dig && !canInsert(aboardAtLoad, t)) ok = false
        if (ok && !relax.dig && !relax.flank && makesSandwich(rivals, t)) ok = false
        if (!ok) continue
        // floor's scarce: stack high before claiming new floor; ties at equal depth go to the row-filling orientation
        let contacts = 0
        for (const r of rivals) if (r.stop === t.stop && touches(t, r)) contacts++
        const glued = contacts ? 0 : 1
        // keep smalls off the wall-side tops, that's where the next unit's column lands
        const cWall = cwf * dlf <= 4 && y > 0 ? bay.cw - (t.c + cwf) : t.c
        // final delivery anchors at the far wall, shallow-packing would strand it mid-bay
        const dKey = deep ? bay.dl - (t.d + dlf) : t.d
        // smalls prefer contact over the rim; bigs stay pure geometry, contact-chasing there wastes space
        const wallKiss = t.c === 0 ? 1 : 0
        const snug = probe.box.size <= 4 && contacts ? -(contacts + wallKiss) : 0
        const key = [t.d >= zone ? 0 : 1, glued, y === 0 ? cwf * dlf : 0, t.y, dKey, dlf, snug, cWall]
        if (beats(key, bestKey)) {
          best = { ...t }
          bestKey = key
        }
        break
      }
    }
  }
  return best ? { slot: best, key: bestKey } : null
}

/** best-ranked spot over both floor orientations */
export function bestFace(bay: BayCtx, rivals: Slot[], probe: Slot, relax: Relax, deep = false): Spot | null {
  const dims = BOX_DIMS[probe.box.size]
  if (!dims) return null
  // the unit's reserved depth zone starts past every co-aboard earlier delivery
  let zone = 0
  for (const s of rivals) if (!s.anchor && s.drop < probe.drop) zone = Math.max(zone, s.d + s.dl)
  // wall-floored bay: cross axis points skyward, so the long side stays on the level depth axis
  const faces: Array<[number, number]> =
    dims.w === dims.l || bay.cross === 'y' ? [[dims.w, dims.l]] : [[dims.w, dims.l], [dims.l, dims.w]]
  let best: Spot | null = null
  for (const [cwf, dlf] of faces) {
    const s = findSpot(bay, rivals, probe, cwf, dlf, dims.h, relax, zone, deep)
    if (s && (!best || beats(s.key, best.key))) best = s
  }
  return best
}

/**
 * Wall scanner: the wall side packs solid before the aisle fills; a box rides a bigger box
 * of its stop before taking floor; the last delivery scans from the far wall. `d0` starts
 * the scan past rows already given away; `region` limits it to one block.
 */
export function scanSpot(
  bay: BayCtx,
  rivals: Slot[],
  probe: Slot,
  d0: number,
  deep: boolean,
  region?: { c0: number; c1: number; d1: number }
): Slot | null {
  const dims = BOX_DIMS[probe.box.size]
  if (!dims) return null
  if (tooBig(bay, probe.box.size)) return null
  const aboardAtLoad = rivals.filter((r) => r.load < probe.load && r.drop > probe.load)
  const size = probe.box.size
  // wall-floored bay: cross axis points skyward, turning would stand the box on end
  const canTurn = !(dims.w === dims.l || bay.cross === 'y')
  const cLo = region?.c0 ?? 0
  const cHi = region?.c1 ?? bay.cw
  const dHi = region?.d1 ?? bay.dl
  const across = cHi - cLo

  let blockEnd = d0
  for (const r of rivals) if (!r.anchor && r.stop === probe.stop) blockEnd = Math.max(blockEnd, r.d + r.dl)
  const capped = blockEnd > d0 ? Math.min(blockEnd, dHi) : dHi

  const underAt = (c: number, d: number, y: number): Slot | undefined =>
    rivals.find((r) => r.y + r.h === y && c >= r.c && c < r.c + r.cw && d >= r.d && d < r.d + r.dl)

  // never auto-rest on another stop's cargo; fits() allows it for pins, hand-moves only
  const ownSupport = (t: Slot): boolean => {
    if (t.y === 0) return true
    for (let dd = 0; dd < t.dl; dd++)
      for (let dc = 0; dc < t.cw; dc++) {
        const u = underAt(t.c + dc, t.d + dd, t.y)
        if (u && !u.anchor && u.stop !== t.stop) return false
      }
    return true
  }
  const sliceOwn = (t: Slot): boolean => !rivals.some((r) => sharesRow(bay, t, r))
  const test = (c: number, d: number, y: number, cwf: number, dlf: number): Slot | null => {
    if (c < cLo || c + cwf > cHi || d < d0 || d + dlf > dHi || y + dims.h > bay.h) return null
    const t: Slot = { ...probe, bay: bay.idx, c, d, y, cw: cwf, dl: dlf, h: dims.h }
    return fits(bay, rivals, t, aboardAtLoad) && ownSupport(t) && sliceOwn(t) ? t : null
  }

  // every cell under the footprint is a strictly bigger box of this stop
  const onBigger = (c: number, d: number, y: number, cwf: number, dlf: number): boolean => {
    for (let dd = 0; dd < dlf; dd++)
      for (let dc = 0; dc < cwf; dc++) {
        const u = underAt(c + dc, d + dd, y)
        if (!u || u.stop !== probe.stop || u.box.size <= size) return false
      }
    return true
  }

  // wall side beside a deep box packed solid to its depth, floor to ceiling
  const aisleFlush = (t: Slot): boolean => {
    if (cLo >= t.c) return false
    for (let cc = cLo; cc < t.c; cc++)
      for (let dd = t.d; dd < t.d + t.dl; dd++)
        for (let yy = 0; yy < bay.h; yy++)
          if (!rivals.some((r) => r.stop === t.stop && cc >= r.c && cc < r.c + r.cw && dd >= r.d && dd < r.d + r.dl && yy >= r.y && yy < r.y + r.h))
            return false
    return true
  }

  // ride a strictly bigger box, lowest flat gaps across the block first
  const onTop = (cwf: number, dlf: number): Slot | null => {
    for (let y = 1; y + dims.h <= bay.h; y++)
      for (let d = d0; d + dlf <= capped; d++)
        for (let i = 0; i + cwf <= across; i++) {
          const c = cLo + i
          if (onBigger(c, d, y, cwf, dlf)) {
            const t = test(c, d, y, cwf, dlf)
            if (t) return t
          }
        }
    return null
  }

  // wall column stacks up, then across toward the aisle, then a row deeper
  const firstFit = (cwf: number, dlf: number, dEnd: number): Slot | null => {
    const span: number[] = []
    for (let d = d0; d + dlf <= dEnd; d++) span.push(d)
    if (deep) span.reverse()
    for (const d of span)
      for (let i = 0; i + cwf <= across; i++)
        for (let y = 0; y + dims.h <= bay.h; y++) {
          const t = test(cLo + i, d, y, cwf, dlf)
          if (t) return t
        }
    return null
  }

  // ride a bigger box first, keeping its own long side deep before turning
  const top = onTop(dims.w, dims.l) ?? (canTurn ? onTop(dims.l, dims.w) : null)
  if (top) return top

  // a small filler stays inside the block instead of opening fresh depth
  if (dims.w * dims.l <= 4 && blockEnd > d0) {
    const s = firstFit(dims.w, dims.l, capped)
    if (s) return s
  }

  if (!canTurn) return firstFit(dims.w, dims.l, dHi)

  // turn across the wall; a deep box drops into the aisle only once the wall's solid to its depth
  const turned = firstFit(dims.l, dims.w, dHi)
  const narrow = firstFit(dims.w, dims.l, dHi)
  if (narrow && aisleFlush(narrow)) return narrow
  return turned ?? narrow
}
