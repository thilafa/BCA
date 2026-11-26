import { createLogContext, linesToCommands, type LogContext } from '../core/log/toCommands'
import type { Command } from '../core/model/commands'
import type { Store } from '../core/model/store'
import type { LogStatus } from '../shared/protocol'
import { LogWatcher } from './logWatcher'

export const LOG_NOT_FOUND = 'Game.log not found'

export interface LogPipelineOptions {
  store: Pick<Store, 'dispatch' | 'dispatchAll'>
  /** null when no log could be resolved; the pipeline then only reports LOG_NOT_FOUND */
  path: string | null
  createWatcher?: (path: string) => LogWatcher
  onStatus?: (status: LogStatus) => void
}

export interface LogPipeline {
  readonly status: LogStatus
  /** Re-reads the whole log with a fresh context, then keeps tailing with that context. */
  resync(): void
  stop(): void
}

/** Log commands may legitimately fail (e.g. an end for a contract this log never accepted); those are skipped. */
function dispatchLogCommands(store: LogPipelineOptions['store'], commands: Command[]): void {
  if (commands.length === 0) return
  if (store.dispatchAll(commands).ok) return
  for (const command of commands) store.dispatch(command)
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
  let ctx: LogContext = createLogContext()
  let status: LogStatus = { connected: false, path }

  watcher.on('line', (line) => dispatchLogCommands(store, linesToCommands([line], ctx)))
  watcher.on('status', (s) => {
    status = s.error ? { connected: s.connected, path: s.path, error: s.error } : { connected: s.connected, path: s.path }
    opts.onStatus?.(status)
  })

  /** Reads everything, then tails from the current end; both happen in one synchronous turn. */
  const resync = (): void => {
    watcher.stop()
    ctx = createLogContext()
    dispatchLogCommands(store, linesToCommands(watcher.readAll(), ctx))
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
