import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createCrashLog, firstLine, MAX_LOG_BYTES, type CrashLogFs } from '../../src/main/crashLog'

const DIR = join('C:', 'data', 'logs')
const FILE = join(DIR, 'main.log')
const OLD = join(DIR, 'main.old.log')
const NOW = new Date('2026-12-07T23:04:10.000Z')

/** an in-memory disk: file contents by path, and every rename in order */
function fakeFs(): CrashLogFs & { files: Map<string, string>; renames: [string, string][]; calls: string[] } {
  const files = new Map<string, string>()
  const renames: [string, string][] = []
  const calls: string[] = []
  return {
    files,
    renames,
    calls,
    appendFileSync(p, s) {
      calls.push('append')
      files.set(p, (files.get(p) ?? '') + s)
    },
    statSync(p) {
      const s = files.get(p)
      if (s === undefined) throw new Error('ENOENT')
      return { size: Buffer.byteLength(s) }
    },
    renameSync(a, b) {
      calls.push('rename')
      renames.push([a, b])
      files.set(b, files.get(a) ?? '')
      files.delete(a)
    },
    mkdirSync() {
      calls.push('mkdir')
    }
  }
}

const setup = () => {
  const fs = fakeFs()
  const log = createCrashLog({ dir: DIR, version: '0.3.14', now: () => NOW, fs })
  const lines = (): string[] => (fs.files.get(FILE) ?? '').split('\n').filter((l) => l !== '')
  return { fs, log, lines, last: () => lines().at(-1) ?? '' }
}

describe('crash log', () => {
  it('writes one line per event: ISO time, version, event, detail as JSON', () => {
    const { fs, log } = setup()
    log.log('start', { pid: 1 })
    expect(fs.files.get(FILE)).toMatch(/^2026-12-07T23:04:10\.000Z 0\.3\.14 start \{"pid":1\}\n$/)
  })

  it('creates the directory once, lazily', () => {
    const { fs, log } = setup()
    expect(fs.calls).toEqual([])
    log.log('a')
    log.log('b')
    expect(fs.calls.filter((c) => c === 'mkdir')).toHaveLength(1)
  })

  it('rotates past 512 KB to main.old.log, one previous file kept', () => {
    const { fs, log } = setup()
    fs.statSync = () => ({ size: MAX_LOG_BYTES + 1 })
    fs.files.set(FILE, 'old\n')
    log.log('start')
    expect(fs.renames).toEqual([[FILE, OLD]])
    expect(fs.calls.indexOf('rename')).toBeLessThan(fs.calls.indexOf('append'))
    expect(fs.files.get(OLD)).toBe('old\n')
  })

  it('does not rotate at or under 512 KB', () => {
    const { fs, log } = setup()
    fs.statSync = () => ({ size: MAX_LOG_BYTES })
    log.log('start')
    expect(fs.renames).toEqual([])
  })

  it('never throws when the disk fails', () => {
    const { fs, log } = setup()
    fs.appendFileSync = () => {
      throw new Error('ENOSPC')
    }
    fs.mkdirSync = () => {
      throw new Error('EROFS')
    }
    expect(() => log.log('start', { pid: 1 })).not.toThrow()
  })

  it('watchApp records child-process-gone with type, reason, exitCode, name', () => {
    const { log, last } = setup()
    const app = new EventEmitter()
    log.watchApp(app as never)
    app.emit('child-process-gone', {}, { type: 'GPU', reason: 'crashed', exitCode: -1073741819, name: 'GPU' })
    expect(last()).toContain('child-process-gone')
    expect(last()).toContain('"type":"GPU","reason":"crashed","exitCode":-1073741819')
  })

  it('watchApp records quit', () => {
    const { log, last } = setup()
    const app = new EventEmitter()
    log.watchApp(app as never)
    app.emit('will-quit', {})
    expect(last()).toMatch(/ quit$/)
  })

  it('watchContents records render-process-gone with the window name', () => {
    const { log, last } = setup()
    const wc = new EventEmitter()
    log.watchContents('main', wc as never)
    wc.emit('render-process-gone', {}, { reason: 'oom', exitCode: 1 })
    expect(last()).toContain('render-process-gone')
    expect(last()).toContain('"window":"main","reason":"oom"')
  })

  it('watchContents records unresponsive and responsive with the window name', () => {
    const { log, lines } = setup()
    const wc = new EventEmitter()
    log.watchContents('overlay', wc as never)
    wc.emit('unresponsive')
    wc.emit('responsive')
    expect(lines()[0]).toContain('window-unresponsive {"window":"overlay"}')
    expect(lines()[1]).toContain('window-responsive {"window":"overlay"}')
  })

  it('keeps appending when the rotation rename fails (a locked file)', () => {
    const { fs, log } = setup()
    fs.statSync = () => ({ size: MAX_LOG_BYTES + 1 })
    fs.renameSync = () => {
      throw new Error('EBUSY')
    }
    log.log('a')
    log.log('b')
    expect(fs.files.get(FILE)).toMatch(/ a\n.* b\n$/)
  })

  it('firstLine shows the user folder as ~, in either slash style and any case', () => {
    const home = 'C:\\Users\\Pilot'
    expect(firstLine(new Error("ENOENT: open 'C:\\Users\\Pilot\\AppData\\x.json'"), home)).toBe("ENOENT: open '~\\AppData\\x.json'")
    expect(firstLine(new Error('EACCES c:/users/pilot/AppData/y'), home)).toBe('EACCES ~/AppData/y')
    expect(firstLine(new Error("open 'C:\\Users\\Pilot'"), home)).toBe("open '~'")
    // another user whose name starts the same stays as it is
    expect(firstLine(new Error('C:\\Users\\Pilots\\z'), home)).toBe('C:\\Users\\Pilots\\z')
    expect(firstLine('no path here', home)).toBe('no path here')
  })

  it('watchProcess records uncaughtException and unhandledRejection by message only (no stack values beyond the first line)', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { log, lines } = setup()
    const proc = new EventEmitter()
    log.watchProcess(proc as never)
    proc.emit('uncaughtExceptionMonitor', new Error('boom\nsecond'))
    proc.emit('unhandledRejection', 'x'.repeat(400) + '\nmore')
    expect(lines()[0]).toContain('uncaught-exception')
    expect(lines()[0]).toContain('"message":"boom"')
    expect(lines()[0]).not.toContain('second')
    expect(lines()[1]).toContain('unhandled-rejection')
    expect(lines()[1]).toContain(`"message":"${'x'.repeat(300)}"`)
    expect(lines()[1]).not.toContain('more')
    // an unhandled rejection still reaches the console, as Node's default warning would
    expect(consoleError).toHaveBeenCalledWith('BCA: unhandled rejection:', 'x'.repeat(300))
    consoleError.mockRestore()
  })

  it('an unhandledRejection whose reason cannot become a string does not throw and still logs a line', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { log, last } = setup()
    const proc = new EventEmitter()
    log.watchProcess(proc as never)
    expect(() => proc.emit('unhandledRejection', Object.create(null))).not.toThrow()
    expect(last()).toContain('unhandled-rejection {"message":"(unprintable)"}')
    consoleError.mockRestore()
  })

  it('listeners do not throw and still log when the user folder cannot be read', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const fs = fakeFs()
    const log = createCrashLog({
      dir: DIR,
      version: '0.3.14',
      now: () => NOW,
      fs,
      homedir: () => {
        throw new Error('ENOENT: no home')
      }
    })
    const proc = new EventEmitter()
    log.watchProcess(proc as never)
    expect(() => proc.emit('unhandledRejection', new Error('nope'))).not.toThrow()
    expect(() => proc.emit('uncaughtExceptionMonitor', new Error('boom'))).not.toThrow()
    const lines = (fs.files.get(FILE) ?? '').split('\n').filter((l) => l !== '')
    expect(lines[0]).toContain('unhandled-rejection {"message":"nope"}')
    expect(lines[1]).toContain('uncaught-exception {"message":"boom"}')
    consoleError.mockRestore()
  })

  it('a listener does not throw when the console fails', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {
      throw new Error('EPIPE')
    })
    const { log, last } = setup()
    const proc = new EventEmitter()
    log.watchProcess(proc as never)
    expect(() => proc.emit('unhandledRejection', 'r')).not.toThrow()
    expect(last()).toContain('unhandled-rejection {"message":"r"}')
    consoleError.mockRestore()
  })

  it('app and window listeners do not throw on a missing details object', () => {
    const { log } = setup()
    const app = new EventEmitter()
    const wc = new EventEmitter()
    log.watchApp(app as never)
    log.watchContents('main', wc as never)
    expect(() => app.emit('child-process-gone', {}, undefined)).not.toThrow()
    expect(() => wc.emit('render-process-gone', {}, undefined)).not.toThrow()
  })

  it('watchProcess does not take over uncaught exceptions (listens on the monitor event only)', () => {
    const { log } = setup()
    const proc = new EventEmitter()
    log.watchProcess(proc as never)
    expect(proc.listenerCount('uncaughtException')).toBe(0)
  })
})
