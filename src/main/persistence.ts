import * as fs from 'node:fs'
import * as path from 'node:path'
import { emptyState, type AppState } from '../core/model/types'

const chains = new Map<string, Promise<void>>()

/** Atomic write (tmp + rename), serialized per file so the last call wins. */
export function writeFileAtomic(file: string, text: string): Promise<void> {
  const prev = chains.get(file) ?? Promise.resolve()
  const next = prev.then(async () => {
    await fs.promises.mkdir(path.dirname(file), { recursive: true })
    const tmp = file + '.tmp'
    await fs.promises.writeFile(tmp, text, 'utf8')
    await fs.promises.rename(tmp, file)
  })
  const tail = next.catch(() => undefined)
  chains.set(file, tail)
  void tail.then(() => {
    if (chains.get(file) === tail) chains.delete(file)
  })
  return next
}

/** Moves an unreadable file aside as `<file>.bad`, replacing any older backup. */
export function quarantine(file: string): void {
  try {
    fs.renameSync(file, file + '.bad')
  } catch {
    // best effort: a failed backup must not prevent starting with defaults
  }
}

export function saveState(file: string, state: AppState): Promise<void> {
  return writeFileAtomic(file, JSON.stringify(state))
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function isAppState(v: unknown): v is AppState {
  return (
    isObject(v) &&
    v.version === 1 &&
    isObject(v.contracts) &&
    isObject(v.aboard) &&
    isObject(v.delivered) &&
    isObject(v.elevatorOverrides) &&
    Array.isArray(v.parseWarnings)
  )
}

export function loadState(file: string): AppState {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    return emptyState()
  }
  try {
    const parsed: unknown = JSON.parse(text)
    if (isAppState(parsed)) return parsed
  } catch {
    // fall through to quarantine
  }
  quarantine(file)
  return emptyState()
}
