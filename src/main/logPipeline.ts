import { EPOCH, parseTimestamp } from '../core/log/parser'
import { initialLogFlight, reduceLogFlight } from '../core/log/flightLog'
import { parseQtLine } from '../core/log/qtJumps'
import { parseProductVersion, parseServicesPort } from '../core/log/servicesLine'
import { departureCommands } from '../core/log/departure'
import { autoConfirmBatch } from '../core/log/stopConfirm'
import { linesToCommands, logContextFor, type LogContext } from '../core/log/toCommands'
import type { Command } from '../core/model/commands'
import type { Store } from '../core/model/store'
import type { AppState } from '../core/model/types'
import type { PlanView } from '../core/plan/buildPlan'
import type { ArrivalSignal, LogStatus } from '../shared/protocol'
import type { LogFlightState } from '../shared/telemetry'
import { LogWatcher } from './logWatcher'

export const LOG_NOT_FOUND = 'Game.log not found'

export interface LogPipelineOptions {
  store: Pick<Store, 'dispatchSettled' | 'dispatchAll' | 'state' | 'plan'>
  /** null when no log could be resolved; the pipeline then only reports LOG_NOT_FOUND */
  path: string | null
  createWatcher?: (path: string) => LogWatcher
  onStatus?: (status: LogStatus) => void
  /** CONFIRM STOPS FROM THE GAME LOG is AUTOMATIC: a live completion applies its CONFIRM batch on its own */
  autoConfirm?: () => boolean
  /** learns the owner's quantum travel times (qtLearning.ts): reset on every full pass, fed every line */
  qt?: { reset(): void; feed(lines: string[]): void }
  /**
   * a live line accepted a hauling contract BCA did not have (AUTO-SCAN ON CONTRACT ACCEPT, spec 2026-11-29 §3.1);
   * never called for the startup pass, a resync, a known contract or one bound to a scanned contract
   */
  onLiveAcceptedHauling?: () => void
  /** an AUTOMATIC confirmation batch was applied; `before` is the plan just before it. Live lines only. */
  onAutoBatch?: (before: PlanView) => void
  /** the owner arrived somewhere, from a live line (never the startup pass or a resync) */
  onLiveArrival?: (signal: ArrivalSignal) => void
  /** onAutoBatch or onLiveArrival threw; the log keeps flowing either way */
  onSignalError?: (e: unknown) => void
  /** a line named the game build or the telemetry port; every pass (startup, resync, live), in file order, one field per call */
  onTelemetryInfo?: (info: { port?: number; build?: string }) => void
  /** the flight state Game.log describes: once after the startup pass and after a resync, then after each live line that changed it */
  onLogFlight?: (state: LogFlightState) => void
}

export interface LogPipeline {
  readonly status: LogStatus
  /** what Game.log says about the current game session */
  readonly logFlight: LogFlightState
  /** Re-reads the whole log with a fresh (store-seeded) context, then keeps tailing with that context. */
  resync(): void
  /**
   * The game's telemetry put the player at a place (a station, city or outpost name as the game shows it): taken
   * like a live log location line, so START, the arrival signal and the departure card follow it the same way.
   */
  gameLocation(name: string, at: string): void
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
    return {
      status,
      logFlight: initialLogFlight(),
      resync() {},
      gameLocation: (name, at) => void store.dispatchSettled([{ type: 'location.fromLog', origin: 'log', at, name }]),
      stop() {}
    }
  }

  const watcher = (opts.createWatcher ?? ((p: string) => new LogWatcher(p)))(path)
  let ctx: LogContext = logContextFor(store.state)
  let status: LogStatus = { connected: false, path }
  let logFlight: LogFlightState = initialLogFlight()

  /** Records what could not be applied as a parse warning; best effort, the log keeps flowing either way. */
  const warn = (line: string): void => {
    try {
      store.dispatchSettled([{ type: 'parse.warning', origin: 'log', line, at: parseTimestamp(line) ?? ctx.lastTimestamp ?? EPOCH }])
    } catch {
      // nothing more can be done for this line
    }
  }

  /** Reports an error from a best-effort side channel; reporting itself can fail without consequence. */
  const sideChannelError = (e: unknown): void => {
    try {
      opts.onSignalError?.(e)
    } catch {
      // nothing more can be done for this signal
    }
  }

  /** The shared view's signals are best effort: a listener that throws is reported and never stops the log. */
  const signal = (call: () => void): void => {
    try {
      call()
    } catch (e) {
      // the view catches up on the next signal
      sideChannelError(e)
    }
  }

  /**
   * Each log location of a live line that the store took as START (an older event, a manual START that wins, or
   * an unknown place took nothing and signals nothing).
   */
  const liveLocations = (commands: Command[]): void => {
    for (const cmd of commands) {
      if (cmd.type !== 'location.fromLog') continue
      const set = store.state.currentLocationSet
      const locationId = store.state.currentLocation
      if (set?.origin !== 'log' || set.at !== cmd.at || locationId === null) continue
      signal(() => opts.onLiveArrival?.({ kind: 'location', locationId, inventory: cmd.code !== undefined }))
    }
  }

  /**
   * The departure card (spec stop-advance §4): a live line that shows the ship moved — a quantum arrival, or a log
   * location the store took at another place — asks about the stops it was working at with work not recorded. Best
   * effort: a failure costs only the card.
   */
  const departures = (stateBefore: AppState, planBefore: PlanView, quantum: boolean, commands: Command[], at: string): void => {
    try {
      const from = stateBefore.currentLocation
      const to = store.state.currentLocation
      const moved = quantum || (commands.some((c) => c.type === 'location.fromLog') && to !== from)
      if (!moved) return
      // the plan before the move: its next stop is the visit the ship was at (SA-R15)
      const left = departureCommands(stateBefore, planBefore, from, quantum ? null : to, at)
      if (left.length > 0) store.dispatchSettled(left)
    } catch (e) {
      sideChannelError(e)
    }
  }

  /**
   * AUTOMATIC: the completions this live line recorded apply their GAME LOG CONFIRM batch, one line at a time
   * (each batch changes the plan), as user entries UNDO reverts like STOP DONE. Only these fresh completions and
   * their parts: older open ones (startup pass, resync, ASK, reverted by UNDO) wait for the owner's tap.
   */
  const autoConfirm = (before: Readonly<Record<string, unknown>> | undefined): void => {
    if (!opts.autoConfirm?.()) return
    const fresh = new Set(Object.keys(store.state.logCompletions ?? {}).filter((key) => !before?.[key]))
    while (fresh.size > 0) {
      const batch = autoConfirmBatch(store.state, store.plan, fresh)
      if (!batch) return
      const plan = store.plan
      // a refused batch stays a line for the owner; either way its completions are not tried again
      if (store.dispatchAll(batch).ok) signal(() => opts.onAutoBatch?.(plan))
      for (const cmd of batch) if (cmd.type === 'log.completionHandled') fresh.delete(cmd.key)
    }
  }

  /**
   * The line's accept added a contract BCA did not have: only hauling accepts become contract.accepted (toCommands),
   * and one already known (a re-logged accept), bound to a contract the owner already scanned (P3-BIND) or archived
   * adds none, so it needs no paid read.
   */
  const acceptedNew = (commands: Command[], before: AppState['contracts']): boolean =>
    commands.some((c) => {
      if (c.type !== 'contract.accepted' || before[c.id]) return false
      const now = store.state.contracts[c.id]
      return now !== undefined && now.boundFrom === undefined
    })

  // Log commands may legitimately fail (e.g. an end for a contract this log never accepted); those are
  // skipped. A dispatch that throws (e.g. a state that cannot be planned) only costs this line.
  /** QT learning is best effort: it never stops the log */
  const learnQt = (lines: string[], fresh: boolean): void => {
    try {
      if (fresh) opts.qt?.reset()
      opts.qt?.feed(lines)
    } catch {
      // the next jump is learned as usual
    }
  }

  /**
   * Side channel: tells the telemetry reader which game build runs and where its server listens. Best effort like
   * the listener: a line the parsers cannot take costs only its own information.
   */
  const telemetryInfo = (line: string): void => {
    signal(() => {
      const build = parseProductVersion(line)
      if (build !== null) opts.onTelemetryInfo?.({ build })
    })
    signal(() => {
      const port = parseServicesPort(line)
      if (port !== null) opts.onTelemetryInfo?.({ port })
    })
  }

  /** Best effort: a line the reducer cannot take leaves the flight state as it was and never stops the log. */
  const reduceFlight = (state: LogFlightState, line: string): LogFlightState => {
    try {
      return reduceLogFlight(state, line)
    } catch (e) {
      sideChannelError(e)
      return state
    }
  }

  watcher.on('line', (line) => {
    telemetryInfo(line)
    const flight = reduceFlight(logFlight, line)
    if (flight !== logFlight) {
      logFlight = flight
      signal(() => opts.onLogFlight?.(flight))
    }
    learnQt([line], false)
    const quantum = parseQtLine(line)?.kind === 'arrived'
    if (quantum) signal(() => opts.onLiveArrival?.({ kind: 'quantum' }))
    const before = store.state.logCompletions
    const contractsBefore = store.state.contracts
    const stateBefore = store.state
    const planBefore = store.plan
    let commands: Command[]
    try {
      commands = linesToCommands([line], ctx)
      store.dispatchSettled(commands)
    } catch {
      warn(line)
      return
    }
    liveLocations(commands)
    departures(stateBefore, planBefore, quantum, commands, parseTimestamp(line) ?? ctx.lastTimestamp ?? new Date().toISOString())
    try {
      autoConfirm(before)
    } catch {
      // the completion stays a line for the owner
    }
    if (acceptedNew(commands, contractsBefore)) {
      try {
        opts.onLiveAcceptedHauling?.()
      } catch {
        // a scan that cannot start never stops the log
      }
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
    learnQt(lines, true)
    for (const line of lines) telemetryInfo(line)
    logFlight = lines.reduce(reduceFlight, initialLogFlight())
    signal(() => opts.onLogFlight?.(logFlight))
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

  const gameLocation = (name: string, at: string): void => {
    const stateBefore = store.state
    const planBefore = store.plan
    const commands: Command[] = [{ type: 'location.fromLog', origin: 'log', at, name }]
    store.dispatchSettled(commands)
    liveLocations(commands)
    departures(stateBefore, planBefore, false, commands, at)
  }

  resync()
  return {
    gameLocation,
    get status() {
      return status
    },
    get logFlight() {
      return logFlight
    },
    resync,
    stop: () => watcher.stop()
  }
}
