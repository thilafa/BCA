// Learning the owner's quantum travel times (Polish 3): the jumps the log pipeline measures (core/log/qtJumps.ts)
// become samples per ship in userData/qt-learned.json, and each ship's fit (core/plan/qt.ts) goes to the clients
// with the status. Only derived numbers are kept: a jump's arrival time, its length and its duration.
import * as fs from 'node:fs'
import { matchLocation } from '../core/data/match'
import type { ReferenceData } from '../core/data/reference'
import { createQtTracker, type QtJump, type QtTracker } from '../core/log/qtJumps'
import { isSystemOrBody } from '../core/model/commands'
import { fitQt, shipForVehicle, type QtDefaults, type QtSample, type QtView } from '../core/plan/qt'
import { isObject, writeFileAtomicSync } from './persistence'

/** the latest jumps kept per ship: the fit follows the owner's current flying */
export const QT_KEEP = 200

/** a measured duration outside these bounds (s) is no plain jump: an interrupted one, an AFK pause, a bad match */
const MIN_JUMP_S = 10
const MAX_JUMP_S = 1800

export interface QtStore {
  /** adds a sample under `ship`; false when that ship already has one arriving at the same time */
  add(ship: string, sample: QtSample): boolean
  samples(ship: string): QtSample[]
  /** the default and every ship's fit, with its sample count */
  view(defaults: QtDefaults): QtView
  /** writes the file when something changed (errors are reported, never thrown) */
  save(): void
}

const isSample = (v: unknown): v is QtSample =>
  isObject(v) && typeof v['at'] === 'string' && typeof v['gm'] === 'number' && Number.isFinite(v['gm']) && typeof v['s'] === 'number' && Number.isFinite(v['s'])

function read(file: string): Map<string, QtSample[]> {
  const out = new Map<string, QtSample[]>()
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown
    const ships = isObject(raw) && isObject(raw['ships']) ? raw['ships'] : {}
    for (const [ship, list] of Object.entries(ships)) if (Array.isArray(list)) out.set(ship, list.filter(isSample).slice(-QT_KEEP))
  } catch {
    // no file yet, or one that cannot be read: start learning again
  }
  return out
}

export function createQtStore({ file, onError }: { file: string; onError?: (e: unknown) => void }): QtStore {
  const ships = read(file)
  let dirty = false
  return {
    add(ship, sample) {
      const list = ships.get(ship) ?? []
      if (list.some((s) => s.at === sample.at)) return false
      list.push(sample)
      list.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
      ships.set(ship, list.slice(-QT_KEEP))
      dirty = true
      return true
    },
    samples: (ship) => [...(ships.get(ship) ?? [])],
    view(defaults) {
      const fits: QtView['ships'] = {}
      for (const [ship, list] of ships) if (list.length > 0) fits[ship] = { ...fitQt(list, defaults), samples: list.length }
      return { defaults, ships: fits }
    },
    save() {
      if (!dirty) return
      try {
        writeFileAtomicSync(file, JSON.stringify({ version: 1, ships: Object.fromEntries(ships) }))
        dirty = false
      } catch (e) {
        onError?.(e)
      }
    }
  }
}

export interface QtLearner {
  /** a new pass over the log (startup, resync): the jump in progress is forgotten */
  reset(): void
  /** log lines in order; learned jumps are added to the store, saved, and reported through onChange */
  feed(lines: string[]): void
}

/**
 * Turns measured jumps into samples: both ends must be BCA places of one system (a system or planet name is not a
 * place), apart, with map positions, and the duration plausible. The vehicle class is keyed by the BCA ship it
 * stands for, or by itself when it is none.
 */
export function createQtLearner({ ref, store, onChange }: { ref: ReferenceData; store: QtStore; onChange: () => void }): QtLearner {
  let tracker: QtTracker = createQtTracker()
  const placeOf = (name: string) => {
    const id = isSystemOrBody(name, ref) ? null : (matchLocation(name, ref.locations)?.id ?? null)
    return id !== null ? (ref.locationById.get(id) ?? null) : null
  }
  const learn = (jump: QtJump): boolean => {
    if (jump.seconds < MIN_JUMP_S || jump.seconds > MAX_JUMP_S) return false
    const a = placeOf(jump.from)
    const b = placeOf(jump.to)
    if (!a?.pos || !b?.pos || a.id === b.id || a.system === null || a.system !== b.system) return false
    const gm = Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y, a.pos.z - b.pos.z) / 1e9
    return store.add(shipForVehicle(jump.vehicle, ref.ships) ?? jump.vehicle, { at: jump.at, gm, s: jump.seconds })
  }
  return {
    reset: () => void (tracker = createQtTracker()),
    feed(lines) {
      let changed = false
      for (const line of lines) {
        const jump = tracker.push(line)
        if (jump && learn(jump)) changed = true
      }
      if (!changed) return
      store.save()
      onChange()
    }
  }
}
