import { normalise } from '@core/telemetry/normalise'
import { RPC } from '@core/telemetry/schema'
import { openGrpcStream, type GrpcEnd } from './grpcStream'
import { bearer } from './passphrase'
import { GAME_HAS_NO_PASSPHRASE, NO_PASSPHRASE, WRONG_PASSPHRASE, type FlightStatus, type TelemetryFrame } from '@shared/telemetry'

export const DEFAULT_TELEMETRY_PORT = 2942
export const RETRY_MS = 5_000
export const BACKOFF_MS = 30_000
/** consecutive failed attempts before retrying every BACKOFF_MS */
export const BACKOFF_AFTER = 6
/** a peer that accepts the connection but never answers is given up on after this long */
export const CONNECT_TIMEOUT_MS = 2_000
const GRPC_UNIMPLEMENTED = 12
/** the passphrase is missing or wrong, or the owner regenerated it in the game (it also closes open streams) */
const GRPC_UNAUTHENTICATED = 16
/** a burst of wrong passphrases: every call fails for up to a second */
const GRPC_RESOURCE_EXHAUSTED = 8
/** the game has no passphrase yet (Game Telemetry was never turned on in its options) */
const GRPC_UNAVAILABLE = 14

export interface TelemetryReaderOptions {
  /** default DEFAULT_TELEMETRY_PORT */
  port?: number
  onFrame(frame: TelemetryFrame): void
  onStatus(status: FlightStatus): void
  /**
   * The passphrase to send, read again before each attempt (the owner's, else the game profile's); null when there is
   * none, and then nothing is dialled: the game refuses every call without one.
   */
  passphrase(): string | null
  /** raw bytes of every stream message, before decoding (the recorder) */
  onRaw?(bytes: Uint8Array): void
  /** tests pass small values */
  retryMs?: number
  backoffMs?: number
  /** how long a peer may take to answer the call before the attempt is dropped (default CONNECT_TIMEOUT_MS) */
  connectTimeoutMs?: number
}

export interface TelemetryReader {
  readonly status: FlightStatus
  start(): void
  /** closes the channel, cancels timers, status 'off' */
  stop(): void
  /** the port from Game.log: reconnects at once on a new value and resets the backoff */
  setPort(port: number): void
  /** shown in the status only */
  setBuild(build: string | null): void
  /** the owner set or cleared a passphrase: an attempt waiting for one is made at once */
  passphraseChanged(): void
}

const NOT_TELEMETRY = 'NOT A TELEMETRY SERVICE'
export { GAME_HAS_NO_PASSPHRASE, NO_PASSPHRASE, WRONG_PASSPHRASE } from '@shared/telemetry'
const UNREADABLE = 'UNREADABLE FRAMES'

const sameStatus = (a: FlightStatus, b: FlightStatus): boolean =>
  a.state === b.state &&
  a.port === b.port &&
  a.build === b.build &&
  a.error === b.error &&
  a.changed.length === b.changed.length &&
  a.changed.every((name, i) => name === b.changed[i])

/** One attempt's resources; once `done`, every later event of it is ignored. */
interface Attempt {
  stream: { close(): void } | null
  delivered: boolean
  changed: string[]
  done: boolean
}

/** Runs a callback of the caller; whatever it throws must not break the reader or surface in the stream's event handlers. */
function guarded(fn: () => void): void {
  try {
    fn()
  } catch {
    // the caller's problem
  }
}

export function createTelemetryReader(opts: TelemetryReaderOptions): TelemetryReader {
  const retryMs = opts.retryMs ?? RETRY_MS
  const backoffMs = opts.backoffMs ?? BACKOFF_MS
  let port = opts.port ?? DEFAULT_TELEMETRY_PORT
  let build: string | null = null
  let running = false
  let failures = 0
  let attempt: Attempt | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  // the passphrase the game last refused: never sent again (a burst of wrong ones locks every client out), so the
  // reader waits for another one (the owner's, or the profile's after a Regenerate)
  let refused: string | null = null
  let status: FlightStatus = { state: 'off', port, build, changed: [], error: null }

  const publish = (next: Partial<FlightStatus>): void => {
    const merged = { ...status, ...next }
    if (sameStatus(status, merged)) return
    status = merged
    guarded(() => opts.onStatus(status))
  }

  const dropAttempt = (): void => {
    if (!attempt) return
    attempt.done = true
    attempt.stream?.close()
    attempt = null
  }

  const cancelRetry = (): void => {
    if (retryTimer) clearTimeout(retryTimer)
    retryTimer = null
  }

  /** the attempt ended: schedule the next one first (a status callback may stop or move the reader), then report */
  const finish = (a: Attempt, outcome: Partial<FlightStatus>): void => {
    if (a.done) return
    dropAttempt()
    if (!a.delivered) failures += 1
    if (running) retryTimer = setTimeout(connect, failures >= BACKOFF_AFTER ? backoffMs : retryMs)
    publish({ state: 'waiting', changed: [], error: null, ...outcome })
  }

  const onEnd = (a: Attempt, end: GrpcEnd, sent: string): void => {
    if (end.kind === 'status' && end.grpcStatus === GRPC_UNAUTHENTICATED) {
      refused = sent
      finish(a, { state: 'error', error: WRONG_PASSPHRASE })
    } else if (end.kind === 'status' && end.grpcStatus === GRPC_UNAVAILABLE) finish(a, { state: 'error', error: GAME_HAS_NO_PASSPHRASE })
    else if (end.kind === 'status' && end.grpcStatus === GRPC_RESOURCE_EXHAUSTED) finish(a, {}) // the next attempt is seconds away: past the lockout
    else if (end.kind === 'bad-message') finish(a, { state: 'error', error: UNREADABLE })
    else if (end.kind === 'not-grpc' || (end.kind === 'status' && end.grpcStatus === GRPC_UNIMPLEMENTED)) finish(a, { state: 'error', error: NOT_TELEMETRY })
    else finish(a, {})
  }

  const onMessage = (a: Attempt, bytes: Uint8Array): void => {
    if (a.done) return
    if (opts.onRaw) guarded(() => opts.onRaw?.(bytes))
    if (a.done) return
    let frame: TelemetryFrame
    try {
      frame = normalise(bytes)
    } catch {
      finish(a, { state: 'error', error: UNREADABLE })
      return
    }
    a.delivered = true
    failures = 0
    for (const name of frame.changed) if (!a.changed.includes(name)) a.changed.push(name)
    publish(a.changed.length > 0 ? { state: 'schema-mismatch', changed: [...a.changed], error: null } : { state: 'connected', changed: [], error: null })
    if (a.done) return // a status callback stopped or moved the reader
    guarded(() => opts.onFrame(frame))
  }

  function connect(): void {
    cancelRetry()
    dropAttempt()
    if (!running) return
    let passphrase: string | null = null
    try {
      passphrase = opts.passphrase()
    } catch {
      passphrase = null
    }
    if (passphrase === null || passphrase === refused) {
      // nothing to send that the game would take: look again at the next retry, without dialling
      retryTimer = setTimeout(connect, retryMs)
      publish({ state: 'error', changed: [], error: passphrase === null ? NO_PASSPHRASE : WRONG_PASSPHRASE })
      return
    }
    refused = null
    const sent = passphrase
    const a: Attempt = { stream: null, delivered: false, changed: [], done: false }
    attempt = a
    a.stream = openGrpcStream(
      port,
      RPC.stream,
      { onMessage: (bytes) => onMessage(a, bytes), onEnd: (end) => onEnd(a, end, sent) },
      { connectTimeoutMs: opts.connectTimeoutMs ?? CONNECT_TIMEOUT_MS, authorization: bearer(sent) }
    )
  }

  return {
    get status() {
      return status
    },
    start() {
      if (running) return
      running = true
      failures = 0
      refused = null // turning telemetry on again tries the passphrase once more
      publish({ state: 'waiting', changed: [], error: null })
      if (running && !attempt && !retryTimer) connect() // a status callback may already have acted
    },
    stop() {
      running = false
      cancelRetry()
      dropAttempt()
      publish({ state: 'off', changed: [], error: null })
    },
    setPort(next) {
      if (!Number.isInteger(next) || next < 1 || next > 65535 || next === port) return
      port = next
      failures = 0
      if (!running) {
        publish({ port })
        return
      }
      cancelRetry()
      dropAttempt()
      publish({ port, state: 'waiting', changed: [], error: null })
      if (running && !attempt && !retryTimer && port === next) connect()
    },
    passphraseChanged() {
      if (!running || attempt) return
      failures = 0
      connect()
    },
    setBuild(next) {
      build = next
      publish({ build })
    }
  }
}
