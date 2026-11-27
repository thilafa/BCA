// Learning the owner's quantum travel times (Polish 3): the jumps the log pipeline measures (core/log/qtJumps.ts)
// become samples per ship in userData/qt-learned.json, and each ship's fit (core/plan/qt.ts) goes to the clients
// with the status. Only derived numbers are kept: a jump's arrival time, its length and its duration. Once per
// install the Game.log backups of the last 90 days seed it, in the background (fix round 1).
import * as fs from 'node:fs'
import { join } from 'node:path'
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
  /** the one-time seed from the log backups has run (seedQtFromBackups) */
  seeded(): boolean
  /** records that the seed ran, saved with the samples */
  markSeeded(info: { at: string; files: number }): void
}

const isSample = (v: unknown): v is QtSample =>
  isObject(v) && typeof v['at'] === 'string' && typeof v['gm'] === 'number' && Number.isFinite(v['gm']) && typeof v['s'] === 'number' && Number.isFinite(v['s'])

type Seeded = { at: string; files: number }

function read(file: string): { ships: Map<string, QtSample[]>; seeded: Seeded | null } {
  const out = new Map<string, QtSample[]>()
  let seeded: Seeded | null = null
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown
    const ships = isObject(raw) && isObject(raw['ships']) ? raw['ships'] : {}
    for (const [ship, list] of Object.entries(ships)) if (Array.isArray(list)) out.set(ship, list.filter(isSample).slice(-QT_KEEP))
    const s = isObject(raw) ? raw['seeded'] : null
    if (isObject(s) && typeof s['at'] === 'string' && typeof s['files'] === 'number') seeded = { at: s['at'], files: s['files'] }
  } catch {
    // no file yet, or one that cannot be read: start learning again
  }
  return { ships: out, seeded }
}

export function createQtStore({ file, onError }: { file: string; onError?: (e: unknown) => void }): QtStore {
  const loaded = read(file)
  const ships = loaded.ships
  let seeded = loaded.seeded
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
        writeFileAtomicSync(file, JSON.stringify({ version: 1, ships: Object.fromEntries(ships), ...(seeded ? { seeded } : {}) }))
        dirty = false
      } catch (e) {
        onError?.(e)
      }
    },
    seeded: () => seeded !== null,
    markSeeded(info) {
      seeded = info
      dirty = true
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

/** backups older than this are left out: an older patch's quantum speeds would skew the fit */
export const QT_SEED_MAX_AGE_DAYS = 90

const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/**
 * The one-time seed (fix round 1): learns the jumps of the Game.log backups (`dir`, the logbackups folder next to the
 * live log) written in the last QT_SEED_MAX_AGE_DAYS, oldest first, each file with a fresh tracker, then records in
 * the store (userData) that it ran. It reads asynchronously and yields between files, so it never holds up startup or
 * the live log. Null when it already ran, or when there is no backups folder (it tries again on the next start).
 */
export async function seedQtFromBackups({
  dir,
  ref,
  store,
  now = Date.now(),
  onChange
}: {
  dir: string
  ref: ReferenceData
  store: QtStore
  now?: number
  onChange: () => void
}): Promise<{ files: number; learned: number } | null> {
  await nextTurn()
  if (store.seeded()) return null
  let names: string[]
  try {
    names = await fs.promises.readdir(dir)
  } catch {
    return null
  }
  const since = now - QT_SEED_MAX_AGE_DAYS * 86_400_000
  const files: { path: string; mtime: number }[] = []
  for (const name of names) {
    if (!name.toLowerCase().endsWith('.log')) continue
    const path = join(dir, name)
    const stat = await fs.promises.stat(path).catch(() => null)
    if (stat?.isFile() && stat.mtimeMs >= since) files.push({ path, mtime: stat.mtimeMs })
  }
  files.sort((a, b) => a.mtime - b.mtime)
  let learned = 0
  // the store, counting what is learned; it saves once at the end
  const counting: QtStore = {
    ...store,
    add: (ship, sample) => {
      const added = store.add(ship, sample)
      if (added) learned++
      return added
    },
    save: () => {}
  }
  for (const f of files) {
    const text = await fs.promises.readFile(f.path, 'utf8').catch(() => null)
    // each file is its own log: a fresh tracker
    if (text !== null) createQtLearner({ ref, store: counting, onChange: () => {} }).feed(text.split(/\r?\n/))
    await nextTurn()
  }
  store.markSeeded({ at: new Date(now).toISOString(), files: files.length })
  store.save()
  if (learned > 0) onChange()
  return { files: files.length, learned }
}
