import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { UPDATE_RESTART_FAILED } from '../../src/shared/protocol'
import { createUpdater, UPDATES_UNAVAILABLE, type UpdateStatus, type UpdaterLike } from '../../src/main/updater'

/** An autoUpdater stand-in: no network, events fired by the test. */
class FakeAutoUpdater extends EventEmitter {
  autoDownload = false
  autoInstallOnAppQuit = false
  checkForUpdates = vi.fn<() => Promise<unknown>>(async () => null)
  quitAndInstall = vi.fn()
}

const START_DELAY_MS = 30_000
const INTERVAL_MS = 6 * 60 * 60 * 1000

let fake: FakeAutoUpdater
let changes: UpdateStatus[]
let log: Mock<(what: string, e: unknown) => void>

const make = (over: { isPackaged?: boolean; enabled?: boolean } = {}) =>
  createUpdater({
    autoUpdater: fake as unknown as UpdaterLike,
    isPackaged: over.isPackaged ?? true,
    enabled: () => over.enabled ?? true,
    onChange: (s) => changes.push(s),
    log
  })

beforeEach(() => {
  vi.useFakeTimers()
  fake = new FakeAutoUpdater()
  changes = []
  log = vi.fn<(what: string, e: unknown) => void>()
})
afterEach(() => vi.useRealTimers())

describe('disabled', () => {
  it('is disabled in development (not packaged): no check, no timers, install does nothing', async () => {
    const u = make({ isPackaged: false })
    u.start()
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 2)
    expect(u.status).toEqual({ state: 'disabled', version: null, error: null })
    expect(fake.checkForUpdates).not.toHaveBeenCalled()
    expect(await u.install()).toBe(false)
    expect(fake.quitAndInstall).not.toHaveBeenCalled()
  })

  it('is disabled when the user turned updates off', async () => {
    const u = make({ enabled: false })
    u.start()
    await vi.advanceTimersByTimeAsync(START_DELAY_MS + 1)
    expect(u.status.state).toBe('disabled')
    expect(fake.checkForUpdates).not.toHaveBeenCalled()
  })
})

describe('schedule', () => {
  it('downloads automatically, installs on quit, and checks 30 s after start then every 6 h', async () => {
    const u = make()
    u.start()
    expect(fake.autoDownload).toBe(true)
    expect(fake.autoInstallOnAppQuit).toBe(true)
    await vi.advanceTimersByTimeAsync(START_DELAY_MS - 1)
    expect(fake.checkForUpdates).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(fake.checkForUpdates).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(INTERVAL_MS)
    expect(fake.checkForUpdates).toHaveBeenCalledTimes(2)
    u.stop()
    await vi.advanceTimersByTimeAsync(INTERVAL_MS)
    expect(fake.checkForUpdates).toHaveBeenCalledTimes(2)
  })
})

describe('state machine', () => {

  it('maps each autoUpdater event to a status', () => {
    const u = make()
    u.start()
    expect(u.status.state).toBe('none')
    fake.emit('checking-for-update')
    expect(u.status).toEqual({ state: 'checking', version: null, error: null })
    fake.emit('update-available', { version: '1.2.0' })
    expect(u.status).toEqual({ state: 'downloading', version: '1.2.0', error: null })
    fake.emit('download-progress', { percent: 40 })
    expect(u.status).toEqual({ state: 'downloading', version: '1.2.0', error: null })
    fake.emit('update-downloaded', { version: '1.2.0' })
    expect(u.status).toEqual({ state: 'ready', version: '1.2.0', error: null })
  })

  it('no update available ends in none', () => {
    const u = make()
    u.start()
    fake.emit('checking-for-update')
    fake.emit('update-not-available', { version: '1.0.0' })
    expect(u.status).toEqual({ state: 'none', version: null, error: null })
  })

  it('notifies on every change, not on repeats', () => {
    const u = make()
    u.start()
    changes.length = 0
    fake.emit('checking-for-update')
    fake.emit('update-available', { version: '1.2.0' })
    fake.emit('download-progress', { percent: 50 })
    expect(changes.map((c) => c.state)).toEqual(['checking', 'downloading'])
  })

  it('an error event becomes unavailable with a short message and never throws', () => {
    const u = make()
    u.start()
    expect(() => fake.emit('error', new Error('503 https://api.github.com/repos/x/y/releases/latest <html>long</html>'))).not.toThrow()
    expect(u.status).toEqual({ state: 'unavailable', version: null, error: UPDATES_UNAVAILABLE })
    expect(UPDATES_UNAVAILABLE).toBe('UPDATES UNAVAILABLE')
    expect(log).toHaveBeenCalled()
  })

  it('a rejected check becomes unavailable too, and the next check can recover', async () => {
    const u = make()
    u.start()
    fake.checkForUpdates.mockRejectedValueOnce(new Error('net::ERR_INTERNET_DISCONNECTED'))
    await vi.advanceTimersByTimeAsync(START_DELAY_MS)
    expect(u.status.state).toBe('unavailable')
    fake.checkForUpdates.mockImplementationOnce(async () => {
      fake.emit('checking-for-update')
      fake.emit('update-not-available', {})
      return null
    })
    await vi.advanceTimersByTimeAsync(INTERVAL_MS)
    expect(u.status.state).toBe('none')
  })

  it('a check that throws synchronously is contained', async () => {
    const u = make()
    u.start()
    fake.checkForUpdates.mockImplementationOnce(() => {
      throw new Error('boom')
    })
    await vi.advanceTimersByTimeAsync(START_DELAY_MS)
    expect(u.status.state).toBe('unavailable')
  })

  it('ready is final: later events and checks do not downgrade it', async () => {
    const u = make()
    u.start()
    fake.emit('update-downloaded', { version: '1.2.0' })
    fake.emit('checking-for-update')
    fake.emit('error', new Error('x'))
    fake.emit('update-not-available', {})
    expect(u.status).toEqual({ state: 'ready', version: '1.2.0', error: null })
    await vi.advanceTimersByTimeAsync(START_DELAY_MS + INTERVAL_MS)
    expect(fake.checkForUpdates).not.toHaveBeenCalled()
  })

  it('does not start a second check while one is downloading', async () => {
    const u = make()
    u.start()
    fake.emit('update-available', { version: '1.2.0' })
    await vi.advanceTimersByTimeAsync(START_DELAY_MS)
    expect(fake.checkForUpdates).not.toHaveBeenCalled()
  })
})

describe('checkNow', () => {
  it('does nothing when not packaged, when updates are off, or before start()', () => {
    for (const over of [{ isPackaged: false }, { enabled: false }]) {
      const u = make(over)
      u.start()
      expect(u.checkNow()).toBe(false)
    }
    const notStarted = make()
    expect(notStarted.checkNow()).toBe(false)
    expect(fake.checkForUpdates).not.toHaveBeenCalled()
  })

  it('checks right away once started, and maps the check to a status', async () => {
    const u = make()
    u.start()
    fake.checkForUpdates.mockImplementationOnce(async () => {
      fake.emit('checking-for-update')
      fake.emit('update-not-available', {})
      return null
    })
    expect(u.checkNow()).toBe(true)
    expect(fake.checkForUpdates).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(0)
    expect(u.status.state).toBe('none')
  })

  it('refuses while checking, downloading or ready', () => {
    const u = make()
    u.start()
    fake.emit('checking-for-update')
    expect(u.checkNow()).toBe(false)
    fake.emit('update-available', { version: '1.2.0' })
    expect(u.checkNow()).toBe(false)
    fake.emit('update-downloaded', { version: '1.2.0' })
    expect(u.checkNow()).toBe(false)
    expect(fake.checkForUpdates).not.toHaveBeenCalled()
  })

  it('does nothing after stop()', () => {
    const u = make()
    u.start()
    u.stop()
    expect(u.checkNow()).toBe(false)
    expect(fake.checkForUpdates).not.toHaveBeenCalled()
  })

  it('may run again after unavailable', async () => {
    const u = make()
    u.start()
    fake.emit('error', new Error('503'))
    expect(u.status.state).toBe('unavailable')
    expect(u.checkNow()).toBe(true)
    expect(fake.checkForUpdates).toHaveBeenCalledTimes(1)
  })

  it('keeps the schedule: the 30 s check and the 6 h interval still run at their times', async () => {
    const u = make()
    u.start()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(u.checkNow()).toBe(true) // the start timer is still pending
    expect(fake.checkForUpdates).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(START_DELAY_MS - 10_000 - 1)
    expect(fake.checkForUpdates).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(fake.checkForUpdates).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(INTERVAL_MS / 2)
    expect(u.checkNow()).toBe(true)
    expect(fake.checkForUpdates).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(INTERVAL_MS / 2)
    expect(fake.checkForUpdates).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(INTERVAL_MS)
    expect(fake.checkForUpdates).toHaveBeenCalledTimes(5)
  })
})

describe('no release published', () => {
  const noRelease: Error[] = [
    Object.assign(new Error('Cannot find latest.yml in the latest release artifacts'), { code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' }),
    Object.assign(new Error('Unable to find latest version on GitHub (https://github.com/x/y/releases/latest), please ensure a production release exists: HttpError: 404'), { statusCode: 404 }),
    new Error('No published versions on GitHub')
  ]
  it.each(noRelease)('an error event ($message) ends in none, with no chip state, and is logged', (e) => {
    const u = make()
    u.start()
    fake.emit('checking-for-update')
    fake.emit('error', e)
    expect(u.status).toEqual({ state: 'none', version: null, error: null })
    expect(log).toHaveBeenCalled()
  })

  it('a rejected check with a 404 ends in none; a 5xx or network error is unavailable', async () => {
    const u = make()
    u.start()
    fake.checkForUpdates.mockRejectedValueOnce(Object.assign(new Error('HttpError: 404'), { statusCode: 404 }))
    await vi.advanceTimersByTimeAsync(START_DELAY_MS)
    expect(u.status.state).toBe('none')
    fake.checkForUpdates.mockRejectedValueOnce(Object.assign(new Error('HttpError: 503'), { statusCode: 503 }))
    await vi.advanceTimersByTimeAsync(INTERVAL_MS)
    expect(u.status.state).toBe('unavailable')
    fake.checkForUpdates.mockRejectedValueOnce(new Error('net::ERR_INTERNET_DISCONNECTED'))
    await vi.advanceTimersByTimeAsync(INTERVAL_MS)
    expect(u.status.state).toBe('unavailable')
  })
})

describe('download failure', () => {
  it('a rejected downloadPromise becomes unavailable and is not an unhandled rejection', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const u = make()
      u.start()
      fake.checkForUpdates.mockImplementationOnce(async () => {
        fake.emit('update-available', { version: '1.2.0' })
        return { downloadPromise: Promise.reject(new Error('ERR_CONNECTION_RESET')) }
      })
      await vi.advanceTimersByTimeAsync(START_DELAY_MS)
      vi.useRealTimers()
      await new Promise((r) => setTimeout(r, 20))
      expect(u.status).toEqual({ state: 'unavailable', version: null, error: UPDATES_UNAVAILABLE })
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })
})

describe('install', () => {
  it('quits and installs only when ready', async () => {
    const u = make()
    u.start()
    for (const ev of ['checking-for-update', 'update-available'] as const) {
      fake.emit(ev, { version: '1.2.0' })
      expect(await u.install()).toBe(false)
    }
    fake.emit('error', new Error('503'))
    expect(await u.install()).toBe(false)
    expect(fake.quitAndInstall).not.toHaveBeenCalled()
    const ready = make()
    ready.start()
    fake.emit('update-downloaded', { version: '1.2.0' })
    expect(await ready.install()).toBe(true)
    expect(fake.quitAndInstall).toHaveBeenCalledTimes(1)
  })

  it('saves state first: quitAndInstall waits for beforeInstall, and a failed save does not block it', async () => {
    const order: string[] = []
    let finishSave!: () => void
    const u = createUpdater({
      autoUpdater: fake as unknown as UpdaterLike,
      isPackaged: true,
      enabled: () => true,
      onChange: () => {},
      log,
      beforeInstall: () => new Promise<void>((r) => (finishSave = () => (order.push('saved'), r()))),
    })
    fake.quitAndInstall.mockImplementation(() => order.push('quitAndInstall'))
    u.start()
    fake.emit('update-downloaded', { version: '1.2.0' })
    const done = u.install()
    const again = u.install() // a second request while saving does nothing
    await Promise.resolve()
    expect(fake.quitAndInstall).not.toHaveBeenCalled()
    finishSave()
    expect(await done).toBe(true)
    expect(await again).toBe(false)
    expect(order).toEqual(['saved', 'quitAndInstall'])

    const failing = createUpdater({
      autoUpdater: fake as unknown as UpdaterLike,
      isPackaged: true,
      enabled: () => true,
      onChange: () => {},
      log,
      beforeInstall: async () => {
        throw new Error('disk full')
      }
    })
    failing.start()
    fake.emit('update-downloaded', { version: '1.2.0' })
    expect(await failing.install()).toBe(true)
    expect(log).toHaveBeenCalledWith('saving before the update failed', expect.any(Error))
  })

  it('says RESTART FAILED when BCA still runs 5 s after quitAndInstall; RESTART again clears it and retries', async () => {
    const u = make()
    u.start()
    fake.emit('update-downloaded', { version: '1.2.0' })
    expect(await u.install()).toBe(true)
    await vi.advanceTimersByTimeAsync(4_999)
    expect(u.status).toEqual({ state: 'ready', version: '1.2.0', error: null })
    await vi.advanceTimersByTimeAsync(1)
    expect(u.status).toEqual({ state: 'ready', version: '1.2.0', error: UPDATE_RESTART_FAILED })
    expect(changes.at(-1)).toEqual(u.status)
    expect(UPDATE_RESTART_FAILED).toBe('RESTART FAILED')
    // still ready: later events do not replace it
    fake.emit('update-not-available')
    expect(u.status.state).toBe('ready')
    expect(await u.install()).toBe(true)
    expect(u.status).toEqual({ state: 'ready', version: '1.2.0', error: null })
    expect(changes.at(-1)).toEqual(u.status)
    expect(fake.quitAndInstall).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(u.status.error).toBe(UPDATE_RESTART_FAILED)
  })

  it('never installs by itself', async () => {
    const u = make()
    u.start()
    fake.emit('update-downloaded', { version: '1.2.0' })
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 3)
    expect(fake.quitAndInstall).not.toHaveBeenCalled()
  })
})
