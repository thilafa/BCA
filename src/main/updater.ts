import { UPDATE_RESTART_FAILED, type UpdateStatus } from '../shared/protocol'

export type { UpdateStatus }

/** The only error text clients see: the updater's own messages (URLs, response bodies) stay in the log. */
export const UPDATES_UNAVAILABLE = 'UPDATES UNAVAILABLE'

const START_DELAY_MS = 30_000
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
/** still running this long after quitAndInstall: the restart did not happen */
const RESTART_TIMEOUT_MS = 5_000

/** The part of electron-updater's autoUpdater this module uses (tests pass a fake). */
export interface UpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  checkForUpdates(): Promise<unknown>
  quitAndInstall(): void
  on(event: string, listener: (...args: any[]) => void): unknown
}

export interface UpdaterOptions {
  autoUpdater: UpdaterLike
  isPackaged: boolean
  /** the user's `updates.enabled` setting, read when the updater is created */
  enabled: () => boolean
  onChange: (status: UpdateStatus) => void
  /** awaited before quitAndInstall: save everything the app would save when it quits */
  beforeInstall?: () => Promise<void>
  log: (what: string, e: unknown) => void
}

export interface Updater {
  readonly status: UpdateStatus
  /** begins the schedule: a check 30 s later, then every 6 h; does nothing while disabled */
  start(): void
  stop(): void
  /**
   * checks right now, as the 6 h schedule does, and leaves the schedule's timers as they are; returns whether it
   * started. False while inactive (not packaged, or updates off), before start() (its listeners map the check's
   * events) and after stop(), and while the state is 'checking', 'downloading' or 'ready'
   */
  checkNow(): boolean
  /**
   * saves state, then quits and installs the downloaded update; only when state is 'ready' (resolves whether it did).
   * If BCA still runs 5 s later, the status error becomes UPDATE_RESTART_FAILED; a second install() tries again
   */
  install(): Promise<boolean>
}

/** electron-updater's errors for a repository without a published Release (HTTP 404, missing latest.yml) */
function isNoRelease(e: unknown): boolean {
  const err = e as { statusCode?: unknown; code?: unknown; message?: unknown } | null
  if (err?.statusCode === 404 || err?.code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND') return true
  return typeof err?.message === 'string' && /404|latest.*\.yml|no published versions/i.test(err.message)
}

const status = (state: UpdateStatus['state'], version: string | null = null, error: string | null = null): UpdateStatus => ({ state, version, error })

/**
 * Auto-update from GitHub Releases. The update downloads by itself and installs when the app quits;
 * restarting to apply it right now happens only through install(), which the owner triggers. Any
 * updater error (no release yet, private repo, offline) is a visible, non-blocking 'unavailable'.
 */
export function createUpdater(o: UpdaterOptions): Updater {
  const { autoUpdater } = o
  const active = o.isPackaged && o.enabled()
  let current = status(active ? 'none' : 'disabled')
  let startTimer: ReturnType<typeof setTimeout> | null = null
  let interval: ReturnType<typeof setInterval> | null = null
  let installing = false
  /** start() ran: the autoUpdater events are mapped to the status */
  let started = false
  let restartTimer: ReturnType<typeof setTimeout> | null = null

  const set = (next: UpdateStatus): void => {
    // ready is final: the update is on disk and waits for the owner
    if (current.state === 'ready' || (next.state === current.state && next.version === current.version && next.error === current.error)) return
    current = next
    o.onChange(current)
  }
  const fail = (e: unknown): void => {
    if (current.state === 'ready') return
    o.log('update check failed', e)
    // no Release published yet (or a private repo, which also answers 404) is not a failure to show
    set(isNoRelease(e) ? status('none') : status('unavailable', null, UPDATES_UNAVAILABLE))
  }

  const check = (): void => {
    if (current.state === 'ready' || current.state === 'downloading') return
    try {
      autoUpdater
        .checkForUpdates()
        // with autoDownload the result carries the download's own promise, which rejects when the download fails
        .then((r) => (r as { downloadPromise?: Promise<unknown> | null } | null)?.downloadPromise?.catch(fail))
        .catch(fail)
    } catch (e) {
      fail(e)
    }
  }

  return {
    get status() {
      return current
    },
    start() {
      if (!active || startTimer || interval) return
      autoUpdater.autoDownload = true
      autoUpdater.autoInstallOnAppQuit = true
      autoUpdater.on('checking-for-update', () => set(status('checking')))
      autoUpdater.on('update-available', (info: { version?: string }) => set(status('downloading', info?.version ?? null)))
      autoUpdater.on('update-not-available', () => set(status('none')))
      // progress repeats the same state: set() drops it
      autoUpdater.on('download-progress', () => set(status('downloading', current.version)))
      autoUpdater.on('update-downloaded', (info: { version?: string }) => set(status('ready', info?.version ?? current.version)))
      autoUpdater.on('error', fail)
      started = true
      startTimer = setTimeout(() => {
        startTimer = null
        check()
        interval = setInterval(check, CHECK_INTERVAL_MS)
      }, START_DELAY_MS)
    },
    stop() {
      if (startTimer) clearTimeout(startTimer)
      if (interval) clearInterval(interval)
      if (restartTimer) clearTimeout(restartTimer)
      startTimer = interval = restartTimer = null
      // stopped: no check on demand either, until start() again
      started = false
    },
    checkNow() {
      if (!active || !started || current.state === 'checking' || current.state === 'downloading' || current.state === 'ready') return false
      // the 30 s start timer and the 6 h interval keep their own times
      check()
      return true
    },
    async install() {
      if (current.state !== 'ready' || installing) return false
      installing = true
      try {
        await o.beforeInstall?.()
      } catch (e) {
        // a failed save must not strand the owner on the old version; the quit handler tries again
        o.log('saving before the update failed', e)
      } finally {
        installing = false
      }
      // ready is final for set(): the restart's outcome is the only change a ready status gets
      const restartError = (error: string | null): void => {
        if (current.error === error) return
        current = { ...current, error }
        o.onChange(current)
      }
      restartError(null)
      if (restartTimer) clearTimeout(restartTimer)
      // electron-updater's quitAndInstall does nothing when its installer cannot start (e.g. the file is gone)
      restartTimer = setTimeout(() => restartError(UPDATE_RESTART_FAILED), RESTART_TIMEOUT_MS)
      restartTimer.unref?.()
      autoUpdater.quitAndInstall()
      return true
    }
  }
}
