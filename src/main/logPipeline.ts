import { EPOCH, parseTimestamp } from '../core/log/parser'
import { linesToCommands, logContextFor, type LogContext } from '../core/log/toCommands'
import type { Store } from '../core/model/store'
import type { LogStatus } from '../shared/protocol'
import { LogWatcher } from './logWatcher'

export const LOG_NOT_FOUND = 'Game.log not found'

export interface LogPipelineOptions {
  store: Pick<Store, 'dispatchSettled' | 'state'>
  /** null when no log could be resolved; the pipeline then only reports LOG_NOT_FOUND */
  path: string | null
  createWatcher?: (path: string) => LogWatcher
  onStatus?: (status: LogStatus) => void
}

export interface LogPipeline {
  readonly status: LogStatus
  /** Re-reads the whole log with a fresh (store-seeded) context, then keeps tailing with that context. */
  resync(): void
  stop(): void
}

/**
 * Feeds a Game.log into the store: one full pass over the existing file, then live tailing.
 * Live lines go through the same context as the full pass, so markers and hauling ids carry over.
 */
export function startLogPipeline(opts: LogPipelineOptions): LogPipeline {
  const { store, path } = opts
  if (path === null) {
    const status: LogStatus = { connected: false, path: null, error: LOG_NOT_FOUND }
    opts.onStatus?.(status)
    return { status, resync() {}, stop() {} }
  }

  const watcher = (opts.createWatcher ?? ((p: string) => new LogWatcher(p)))(path)
  let ctx: LogContext = logContextFor(store.state)
  let status: LogStatus = { connected: false, path }

  /** Records what could not be applied as a parse warning; best effort, the log keeps flowing either way. */
  const warn = (line: string): void => {
    try {
      store.dispatchSettled([{ type: 'parse.warning', origin: 'log', line, at: parseTimestamp(line) ?? ctx.lastTimestamp ?? EPOCH }])
    } catch {
      // nothing more can be done for this line
    }
  }

  // Log commands may legitimately fail (e.g. an end for a contract this log never accepted); those are
  // skipped. A dispatch that throws (e.g. a state that cannot be planned) only costs this line.
  watcher.on('line', (line) => {
    try {
      store.dispatchSettled(linesToCommands([line], ctx))
    } catch {
      warn(line)
    }
  })
  watcher.on('status', (s) => {
    status = s.error ? { connected: s.connected, path: s.path, error: s.error } : { connected: s.connected, path: s.path }
    opts.onStatus?.(status)
  })

  /** Reads every complete line, then tails from just after it; both happen in one synchronous turn. */
  const resync = (): void => {
    watcher.stop()
    ctx = logContextFor(store.state)
    const { lines, offset } = watcher.readAll()
    try {
      store.dispatchSettled(linesToCommands(lines, ctx))
    } catch (e) {
      // a throwing pass must never keep the app from starting or stop the tailing
      warn(`BCA could not apply the log (${lines.length} lines): ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      // continue right after the last complete line, so a line being written now is not lost
      watcher.start(offset)
    }
  }

  resync()
  return {
    get status() {
      return status
    },
    resync,
    stop: () => watcher.stop()
  }
}
