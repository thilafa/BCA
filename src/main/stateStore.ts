import * as path from 'node:path'
import type { ReferenceData } from '../core/data/reference'
import { Store } from '../core/model/store'
import { emptyState, type AppState } from '../core/model/types'
import type { CostSettings } from '../core/plan/travel'
import { debouncedSaver, historyFileOf, loadHistory, loadState, quarantine, saveHistory, saveState, UnmovableFileError } from './persistence'

/** What the user must know about the saved state; shown in the status message and the top band. */
export interface StateHealth {
  /** "STATE NOT SAVED: <reason>" while changes are not reaching state.json; null once a save succeeds */
  saveError: string | null
  /** a startup problem with the saved state (e.g. it was reset), null when there was none */
  warning: string | null
}

export interface PersistentStoreOptions {
  file: string
  ref: ReferenceData
  costs: CostSettings
  debounceMs: number
  /** called whenever the health changes */
  onHealth?: (health: StateHealth) => void
}

export interface PersistentStore {
  readonly store: Store
  readonly health: StateHealth
  /** saves now (no-op while the file is unreadable) */
  flush(): Promise<void>
  /** stops saving on changes */
  stop(): void
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/**
 * Opens the store over state.json and keeps it saved:
 * - an unreadable file (anything but "missing"), or a malformed one that could not be moved aside,
 *   is left untouched: the session starts empty and is never saved over it (restart once it can be
 *   read / moved aside);
 * - a state that cannot be planned is moved aside as `.bad` and the session starts empty with a warning;
 *   one that cannot be moved aside is left untouched and never saved over, like an unreadable file;
 * - a failed save shows as STATE NOT SAVED until a later save succeeds;
 * - the archived runs (Polish 4) live in history.json beside it, written only when they changed. One that cannot
 *   be read is left untouched and never saved over (history starts empty, with a warning); a malformed one is moved
 *   aside as `.bad`.
 */
export function openPersistentStore(opts: PersistentStoreOptions): PersistentStore {
  const { file, ref, costs } = opts
  let health: StateHealth = { saveError: null, warning: null }
  const setHealth = (patch: Partial<StateHealth>): void => {
    const next = { ...health, ...patch }
    if (next.saveError === health.saveError && next.warning === health.warning) return
    health = next
    opts.onHealth?.(health)
  }

  let loaded: AppState = emptyState()
  let writable = true
  try {
    loaded = loadState(file)
  } catch (e) {
    writable = false
    const when = e instanceof UnmovableFileError ? 'it can be moved aside' : 'it can be read'
    health = { ...health, saveError: `STATE NOT SAVED: ${errorText(e)}; restart BCA once ${when}` }
  }
  const historyFile = historyFileOf(file)
  let historyWritable = true
  try {
    loaded = { ...loaded, ...loadHistory(historyFile) }
  } catch (e) {
    historyWritable = false
    const when = e instanceof UnmovableFileError ? 'it can be moved aside' : 'it can be read'
    health = { ...health, warning: `HISTORY NOT LOADED: ${errorText(e)}; restart BCA once ${when}` }
  }

  let store: Store
  try {
    store = new Store(loaded, ref, costs)
  } catch (e) {
    // the archived runs are not part of what could not be planned: they stay (and history.json is not emptied)
    store = new Store({ ...emptyState(), history: loaded.history, ...(loaded.historyFolded && { historyFolded: loaded.historyFolded }) }, ref, costs)
    const reason = `STATE RESET: saved state could not be planned (${errorText(e)})`
    if (quarantine(file)) {
      health = { ...health, warning: `${reason}; moved to ${path.basename(file)}.bad` }
    } else {
      // it is still in place: saving would overwrite it
      writable = false
      health = {
        saveError: `STATE NOT SAVED: ${path.basename(file)} could not be moved aside; restart BCA once it can be`,
        warning: `${reason}; it could not be moved aside`
      }
    }
  }

  // the history as last saved (or loaded): history.json is written only when it changed
  let savedHistory = store.state.history
  let savedFolded = store.state.historyFolded
  const save = async (): Promise<void> => {
    if (!writable) return
    try {
      const state = store.state
      if (historyWritable && (state.history !== savedHistory || state.historyFolded !== savedFolded)) {
        await saveHistory(historyFile, state)
        savedHistory = state.history
        savedFolded = state.historyFolded
      }
      await saveState(file, state)
      setHealth({ saveError: null })
    } catch (e) {
      setHealth({ saveError: `STATE NOT SAVED: ${errorText(e)}` })
      throw e
    }
  }
  // a failed scheduled save is already reported through the health
  const saver = debouncedSaver(save, opts.debounceMs)
  const unsubscribe = store.subscribe(() => saver.schedule())

  return {
    store,
    get health() {
      return health
    },
    flush: () => saver.flush(),
    stop: unsubscribe
  }
}
