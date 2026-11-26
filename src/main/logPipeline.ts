import { createLogContext, linesToCommands, type LogContext } from '../core/log/toCommands'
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
  /**
   * A fresh context that already knows every log contract in the store, so objective, end and
   * reward lines for contracts accepted in an earlier game session (an earlier Game.log) still apply.
   */
  const seededContext = (): LogContext => {
    const ctx = createLogContext()
    for (const c of Object.values(store.state.contracts)) if (c.origin === 'log') ctx.haulingIds.add(c.id)
    return ctx
  }
  let ctx: LogContext = seededContext()
  let status: LogStatus = { connected: false, path }

  // Log commands may legitimately fail (e.g. an end for a contract this log never accepted); those are skipped.
  watcher.on('line', (line) => store.dispatchSettled(linesToCommands([line], ctx)))
  watcher.on('status', (s) => {
    status = s.error ? { connected: s.connected, path: s.path, error: s.error } : { connected: s.connected, path: s.path }
    opts.onStatus?.(status)
  })

  /** Reads everything, then tails from the current end; both happen in one synchronous turn. */
  const resync = (): void => {
    watcher.stop()
    ctx = seededContext()
    store.dispatchSettled(linesToCommands(watcher.readAll(), ctx))
    watcher.start()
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
