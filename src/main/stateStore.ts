import * as path from 'node:path'
import type { ReferenceData } from '../core/data/reference'
import { reconcileHistory } from '../core/model/run'
import { Store } from '../core/model/store'
import { emptyState, type AppState } from '../core/model/types'
import type { CostSettings } from '../core/plan/travel'
import { debouncedSaver, historyFileOf, LaterVersionError, loadHistory, loadState, mergeHistory, quarantine, saveHistory, saveState, UnmovableFileError } from './persistence'

/** What the user must know about the saved state; shown in the status message and the top band. */
export interface StateHealth {
  /** "STATE NOT SAVED: <reason>" while changes are not reaching state.json; null once a save succeeds */
  saveError: string | null
  /** a startup problem with the saved state (e.g. it was reset), null when there was none */
  warning: string | null
  /** "HISTORY NOT SAVED: <reason>" while the archived runs are not reaching history.json (retried); null once saved */
  historyError: string | null
}

export interface PersistentStoreOptions {
  file: string
  ref: ReferenceData
  costs: CostSettings
  debounceMs: number
  /** how long after a failed history.json write it is tried again (default 30 s) */
  historyRetryMs?: number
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

/** the refusal of ARCHIVE RUN while the archived runs cannot be kept */
export const archiveUnavailable = (reason: string): string => `ARCHIVE RUN UNAVAILABLE: ${reason}`

/**
 * Opens the store over state.json and keeps it saved:
 * - an unreadable file (anything but "missing"), or a malformed one that could not be moved aside,
 *   is left untouched: the session starts empty and is never saved over it (restart once it can be
 *   read / moved aside);
 * - a state that cannot be planned is moved aside as `.bad` and the session starts empty with a warning;
 *   one that cannot be moved aside is left untouched and never saved over, like an unreadable file;
 * - a failed save shows as STATE NOT SAVED until a later save succeeds;
 * - the archived runs (Polish 4) live in history.json beside it, written (atomically) before state.json and only when
 *   they changed. One that cannot be read, or that a later BCA wrote, is left untouched and never saved over;
 *   a malformed one is moved aside as `.bad` (HISTORY RESET). While history.json cannot be written ARCHIVE RUN is
 *   refused with the reason; a failed history write is reported apart (HISTORY NOT SAVED), retried, and never stops
 *   state.json, which then carries the archived runs itself so a restart loses nothing. Loading merges that copy and
 *   reconciles the state with its history (a crash between the two writes counts nothing twice).
 */
export function openPersistentStore(opts: PersistentStoreOptions): PersistentStore {
  const { file, ref, costs } = opts
  const historyFile = historyFileOf(file)
  const historyName = path.basename(historyFile)
  let health: StateHealth = { saveError: null, warning: null, historyError: null }
  const setHealth = (patch: Partial<StateHealth>): void => {
    const next = { ...health, ...patch }
    if (next.saveError === health.saveError && next.warning === health.warning && next.historyError === health.historyError) return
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
  // history.json, and why it cannot be written when it cannot (it is then never saved over)
  let historyBlocked: string | null = null
  let fromFile: Pick<AppState, 'history' | 'historyFolded'> = { history: [] }
  try {
    const { reset, ...history } = loadHistory(historyFile)
    fromFile = history
    if (reset) health = { ...health, warning: `HISTORY RESET: ${historyName} was malformed; moved to ${historyName}.bad` }
  } catch (e) {
    const when = e instanceof UnmovableFileError ? 'it can be moved aside' : e instanceof LaterVersionError ? 'a BCA that reads it is installed' : 'it can be read'
    historyBlocked = errorText(e)
    health = { ...health, warning: `HISTORY NOT LOADED: ${errorText(e)}; restart BCA once ${when}` }
  }
  // state.json's own copy of the runs history.json had not taken yet (I2), then the state made consistent with it
  const merged = mergeHistory(fromFile, { history: loaded.history, ...(loaded.historyFolded && { historyFolded: loaded.historyFolded }) })
  const { historyFolded: _stale, ...rest } = loaded
  loaded = reconcileHistory({ ...rest, ...merged })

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
        ...health,
        saveError: `STATE NOT SAVED: ${path.basename(file)} could not be moved aside; restart BCA once it can be`,
        warning: `${reason}; it could not be moved aside`
      }
    }
  }
  // I1: while the archived runs cannot reach history.json, nothing more is archived
  store.setGuard((cmd) => {
    if (cmd.type !== 'run.archive') return null
    if (historyBlocked !== null) return archiveUnavailable(historyBlocked)
    if (health.historyError !== null) return archiveUnavailable(health.historyError)
    return null
  })

  // the history as history.json holds it (loaded, or last written): written again only when it changed
  let savedHistory = fromFile.history === merged.history && fromFile.historyFolded === merged.historyFolded ? store.state.history : null
  let savedFolded = store.state.historyFolded
  const historySaved = (s: AppState): boolean => s.history === savedHistory && s.historyFolded === savedFolded
  let retry: NodeJS.Timeout | null = null

  /** writes history.json when it changed; a failure is reported and retried, never thrown */
  const saveHistoryIfChanged = async (): Promise<void> => {
    const state = store.state
    if (historyBlocked !== null) return
    if (historySaved(state)) {
      // e.g. UNDO of an archive whose write failed: history.json already holds this history, nothing is unsaved
      setHealth({ historyError: null })
      return
    }
    try {
      await saveHistory(historyFile, state)
      savedHistory = state.history
      savedFolded = state.historyFolded
      setHealth({ historyError: null })
    } catch (e) {
      setHealth({ historyError: `HISTORY NOT SAVED: ${errorText(e)}` })
      if (retry === null) {
        retry = setTimeout(() => {
          retry = null
          saver.schedule()
        }, opts.historyRetryMs ?? 30_000)
        retry.unref?.()
      }
    }
  }

  const save = async (): Promise<void> => {
    await saveHistoryIfChanged()
    if (!writable) return
    try {
      const state = store.state
      // history.json does not hold the archived runs yet: state.json keeps them meanwhile (I2)
      await saveState(file, state, { withHistory: !historySaved(state) })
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
    stop: () => {
      unsubscribe()
      if (retry !== null) clearTimeout(retry)
      retry = null
    }
  }
}
