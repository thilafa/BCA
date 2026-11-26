import * as fs from 'node:fs'
import * as path from 'node:path'
import type { BoxPlacement } from '../core/hold/types'
import { emptyState, type AppState } from '../core/model/types'

const chains = new Map<string, Promise<void>>()

const chainKey = (file: string): string => (process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file))

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Synchronous atomic write (tmp + rename); removes the tmp file on failure and rethrows. */
export function writeFileAtomicSync(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  try {
    fs.writeFileSync(tmp, text, 'utf8')
    fs.renameSync(tmp, file)
  } catch (e) {
    fs.rmSync(tmp, { force: true })
    throw e
  }
}

/** Atomic write (tmp + rename), serialized per file so the last call wins. */
export function writeFileAtomic(file: string, text: string): Promise<void> {
  const key = chainKey(file)
  const prev = chains.get(key) ?? Promise.resolve()
  const next = prev.then(async () => {
    await fs.promises.mkdir(path.dirname(file), { recursive: true })
    const tmp = file + '.tmp'
    await fs.promises.writeFile(tmp, text, 'utf8')
    await fs.promises.rename(tmp, file)
  })
  const tail = next.catch(() => undefined)
  chains.set(key, tail)
  void tail.then(() => {
    if (chains.get(key) === tail) chains.delete(key)
  })
  return next
}

/** Moves an unreadable file aside as `<file>.bad`, replacing any older backup; false when that failed. */
export function quarantine(file: string): boolean {
  try {
    fs.renameSync(file, file + '.bad')
    return true
  } catch {
    // best effort: a failed backup must not prevent starting with defaults
    return false
  }
}

export function saveState(file: string, state: AppState): Promise<void> {
  return writeFileAtomic(file, JSON.stringify(state))
}

export interface DebouncedSaver {
  /** (Re)starts the delay; the save runs once it elapses without another schedule(). */
  schedule(): void
  /** Cancels any pending delay and saves now. */
  flush(): Promise<void>
}

/** Coalesces bursts of changes into one save; a failed scheduled save goes to `onError`. */
export function debouncedSaver(save: () => Promise<void>, ms: number, onError: (e: unknown) => void = () => {}): DebouncedSaver {
  let timer: NodeJS.Timeout | null = null
  const cancel = (): void => {
    if (timer) clearTimeout(timer)
    timer = null
  }
  return {
    schedule() {
      cancel()
      timer = setTimeout(() => {
        timer = null
        save().catch(onError)
      }, ms)
    },
    flush() {
      cancel()
      return save()
    }
  }
}

/** A file that exists (or may exist) but could not be read: it must be left untouched and never saved over. */
export class UnreadableFileError extends Error {
  constructor(
    readonly file: string,
    cause: unknown
  ) {
    super(`${path.basename(file)} could not be read (${(cause as NodeJS.ErrnoException)?.code ?? String(cause)})`)
    this.name = 'UnreadableFileError'
  }
}

/** Reads a text file; null when it does not exist; throws UnreadableFileError for any other failure. */
export function readIfExists(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw new UnreadableFileError(file, e)
  }
}

const isPlacement = (v: unknown): boolean =>
  isObject(v) &&
  typeof v.boxId === 'string' &&
  typeof v.bayId === 'string' &&
  [v.x, v.y, v.z].every((n) => Number.isInteger(n) && (n as number) >= 0) &&
  [v.w, v.l, v.h].every((n) => Number.isInteger(n) && (n as number) >= 1) &&
  typeof v.rotated === 'boolean'

/**
 * A placement map as saved: entries that are not a placement under their own box id are dropped one
 * by one (a map that is not an object at all is dropped whole); `dropped` counts them.
 */
function placementsOf(v: unknown): { map: Record<string, BoxPlacement>; dropped: number } {
  if (v === undefined) return { map: {}, dropped: 0 }
  if (!isObject(v)) return { map: {}, dropped: 1 }
  const kept = Object.entries(v).filter(([key, p]) => isPlacement(p) && (p as { boxId: string }).boxId === key)
  return { map: Object.fromEntries(kept) as Record<string, BoxPlacement>, dropped: Object.keys(v).length - kept.length }
}

function isAppState(v: unknown): v is AppState {
  return (
    isObject(v) &&
    (v.version === 1 || v.version === 2) &&
    isObject(v.contracts) &&
    isObject(v.aboard) &&
    isObject(v.delivered) &&
    isObject(v.elevatorOverrides) &&
    Array.isArray(v.parseWarnings) &&
    (v.currentLocation === null || typeof v.currentLocation === 'string') &&
    (v.shipName === null || typeof v.shipName === 'string') &&
    (v.manualOrder === null || Array.isArray(v.manualOrder))
  )
}

/** A malformed state file that could not be moved aside: it must be left untouched and never saved over. */
export class UnmovableFileError extends Error {
  constructor(readonly file: string) {
    super(`${path.basename(file)} is malformed and could not be moved aside`)
    this.name = 'UnmovableFileError'
  }
}

/**
 * Loads saved state. A missing file is a fresh start; unparseable or malformed content is moved
 * aside as `.bad` (when that fails it throws UnmovableFileError and leaves the file in place); a
 * file that cannot be read at all (locked, permissions, ...) throws UnreadableFileError and is left
 * untouched. A malformed placement or pin entry is dropped on its own with a warning: the rest of
 * the state (contracts, counts) is kept.
 */
export function loadState(file: string): AppState {
  const text = readIfExists(file)
  if (text === null) return emptyState()
  try {
    const parsed: unknown = JSON.parse(text)
    if (isAppState(parsed)) {
      const placements = placementsOf((parsed as Partial<AppState>).boxPlacements)
      const pins = placementsOf((parsed as Partial<AppState>).boxPins)
      const dropped = placements.dropped + pins.dropped
      const warnings =
        dropped === 0
          ? parsed.parseWarnings
          : [...parsed.parseWarnings, { line: `PLACEMENTS DROPPED: ${dropped} malformed saved ${dropped === 1 ? 'entry' : 'entries'}`, at: new Date().toISOString() }]
      // a v1 file (before hold planning) upgrades in memory and is saved as v2 on the next save
      return { ...parsed, version: 2, boxPlacements: placements.map, boxPins: pins.map, parseWarnings: warnings }
    }
  } catch {
    // fall through to quarantine
  }
  if (!quarantine(file)) throw new UnmovableFileError(file)
  return emptyState()
}
