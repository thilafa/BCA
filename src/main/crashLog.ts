import * as nodeFs from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * A small on-disk log of process failures (userData/logs/main.log), so an unexplained close can be diagnosed. It
 * records only event names, reasons, exit codes, process types, timestamps and the app version: never keys, tokens,
 * player identifiers or contract content. Nothing is ever sent anywhere.
 */

/** past this size main.log moves to main.old.log (one previous file kept) */
export const MAX_LOG_BYTES = 512 * 1024
/** an error message keeps its first line, cut to this length */
const MAX_MESSAGE = 300

export interface CrashLogFs {
  appendFileSync(p: string, s: string): void
  statSync(p: string): { size: number }
  renameSync(a: string, b: string): void
  mkdirSync(p: string, o: { recursive: true }): void
}

export type CrashDetail = Record<string, string | number | boolean | null>

export interface CrashLog {
  /** appends one line; never throws */
  log(event: string, detail?: CrashDetail): void
  watchApp(app: Pick<Electron.App, 'on'>): void
  watchProcess(proc: Pick<NodeJS.Process, 'on'>): void
  watchContents(name: string, wc: Pick<Electron.WebContents, 'on'>): void
}

/** the user's folder in either slash style and any case, so a path in a message shows as `~` */
function homePattern(home: string): RegExp | null {
  const parts = home.split(/[\\/]+/).filter((p) => p !== '')
  if (parts.length === 0) return null
  const escaped = parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const lead = /^[\\/]/.test(home) ? '[\\\\/]+' : ''
  // only the whole folder name: C:\Users\Pilot is not the start of C:\Users\Pilots
  return new RegExp(lead + escaped.join('[\\\\/]+') + `(?=[\\\\/'"\\s:;,)\\]]|$)`, 'gi')
}

/** shown when a thrown value cannot be turned into text (a null-prototype object, a throwing toString) */
const UNPRINTABLE = '(unprintable)'

/**
 * the first line of an error's message (or of anything thrown), the user's folder as `~`, at most 300 characters;
 * never throws: an unreadable user folder leaves paths as they are, an unprintable value gives '(unprintable)'
 */
export function firstLine(e: unknown, home: string | (() => string) = homedir): string {
  let line: string
  try {
    line = String(e instanceof Error ? e.message : e).split('\n')[0]!
  } catch {
    return UNPRINTABLE
  }
  let pattern: RegExp | null = null
  try {
    pattern = homePattern(typeof home === 'function' ? home() : home)
  } catch {
    // no user folder to hide
  }
  return (pattern === null ? line : line.replace(pattern, '~')).slice(0, MAX_MESSAGE)
}

/** wraps an event listener so it never throws into the emitter (Node's process events, Electron's app events) */
function guard<A extends unknown[]>(fn: (...args: A) => void): (...args: A) => void {
  return (...args) => {
    try {
      fn(...args)
    } catch {
      // a diagnostic listener must never add a failure of its own
    }
  }
}

export function createCrashLog(deps: {
  dir: string
  version: string
  now?: () => Date
  fs?: CrashLogFs
  homedir?: () => string
}): CrashLog {
  const fs = deps.fs ?? nodeFs
  const now = deps.now ?? (() => new Date())
  const home = deps.homedir ?? homedir
  const message = (e: unknown): string => firstLine(e, home)
  const file = join(deps.dir, 'main.log')
  const old = join(deps.dir, 'main.old.log')
  let dirMade = false

  function log(event: string, detail?: CrashDetail): void {
    try {
      if (!dirMade) {
        fs.mkdirSync(deps.dir, { recursive: true })
        dirMade = true
      }
      let size = 0
      try {
        size = fs.statSync(file).size
      } catch {
        // no file yet
      }
      if (size > MAX_LOG_BYTES) {
        try {
          fs.renameSync(file, old)
        } catch {
          // a briefly locked file (a viewer, antivirus): keep appending, the next line tries again
        }
      }
      const json = detail === undefined ? '' : ` ${JSON.stringify(detail)}`
      fs.appendFileSync(file, `${now().toISOString()} ${deps.version} ${event}${json}\n`)
    } catch {
      // the log must never take BCA down (disk full, read-only folder)
    }
  }

  return {
    log,
    watchApp(app) {
      app.on(
        'child-process-gone',
        guard((_e, d) => log('child-process-gone', { type: d.type, reason: d.reason, exitCode: d.exitCode, name: d.name ?? null }))
      )
      app.on('will-quit', guard(() => log('quit')))
    },
    watchProcess(proc) {
      // the monitor event leaves Node's and Electron's own handling of an uncaught exception as it was
      proc.on('uncaughtExceptionMonitor', guard((e) => log('uncaught-exception', { message: message(e) })))
      // any listener replaces Node's default warning, so the console keeps seeing it here
      proc.on(
        'unhandledRejection',
        guard((reason) => {
          const text = message(reason)
          try {
            console.error('BCA: unhandled rejection:', text)
          } catch {
            // a closed console must not stop the line below
          }
          log('unhandled-rejection', { message: text })
        })
      )
    },
    watchContents(name, wc) {
      wc.on(
        'render-process-gone',
        guard((_e, d) => log('render-process-gone', { window: name, reason: d.reason, exitCode: d.exitCode }))
      )
      wc.on('unresponsive', guard(() => log('window-unresponsive', { window: name })))
      wc.on('responsive', guard(() => log('window-responsive', { window: name })))
    }
  }
}
