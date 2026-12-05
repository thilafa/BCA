import * as grpc from '@grpc/grpc-js'
import { normalise } from '@core/telemetry/normalise'
import { RPC } from '@core/telemetry/schema'
import type { FlightStatus, TelemetryFrame } from '@shared/telemetry'

export const DEFAULT_TELEMETRY_PORT = 2942
export const RETRY_MS = 5_000
export const BACKOFF_MS = 30_000
/** consecutive failed attempts before retrying every BACKOFF_MS */
export const BACKOFF_AFTER = 6
/** a peer that accepts the connection but never completes the HTTP/2 handshake is given up on after this long */
const CONNECT_TIMEOUT_MS = 2_000

export interface TelemetryReaderOptions {
  /** default DEFAULT_TELEMETRY_PORT */
  port?: number
  onFrame(frame: TelemetryFrame): void
  onStatus(status: FlightStatus): void
  /** raw bytes of every stream message, before decoding (the recorder) */
  onRaw?(bytes: Uint8Array): void
  /** tests pass small values */
  retryMs?: number
  backoffMs?: number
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
}

const NOT_TELEMETRY = 'NOT A TELEMETRY SERVICE'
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
  client: grpc.Client
  call: grpc.ClientReadableStream<Buffer>
  connectTimer: ReturnType<typeof setTimeout> | null
  delivered: boolean
  changed: string[]
  done: boolean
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
  let status: FlightStatus = { state: 'off', port, build, changed: [], error: null }

  const publish = (next: Partial<FlightStatus>): void => {
    const merged = { ...status, ...next }
    if (sameStatus(status, merged)) return
    status = merged
    opts.onStatus(status)
  }

  const teardown = (a: Attempt): void => {
    a.done = true
    if (a.connectTimer) clearTimeout(a.connectTimer)
    a.call.removeAllListeners('data')
    a.call.removeAllListeners('end')
    a.call.cancel() // raises CANCELLED on the call; its 'error' listener below swallows it
    a.client.close()
  }

  const dropAttempt = (): void => {
    if (!attempt) return
    teardown(attempt)
    attempt = null
  }

  const cancelRetry = (): void => {
    if (retryTimer) clearTimeout(retryTimer)
    retryTimer = null
  }

  /** the attempt ended: report what it showed and schedule the next one */
  const finish = (a: Attempt, outcome: Partial<FlightStatus>): void => {
    if (a.done) return
    teardown(a)
    attempt = null
    if (!a.delivered) failures += 1
    publish({ state: 'waiting', changed: [], error: null, ...outcome })
    retryTimer = setTimeout(connect, failures >= BACKOFF_AFTER ? backoffMs : retryMs)
  }

  const onMessage = (a: Attempt, bytes: Buffer): void => {
    if (a.done) return
    opts.onRaw?.(bytes)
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
    opts.onFrame(frame)
  }

  function connect(): void {
    retryTimer = null
    if (!running) return
    const client = new grpc.Client(`127.0.0.1:${port}`, grpc.credentials.createInsecure(), {
      // Our own timer drives the retries. The channel's reconnect backoff is set long so a closed client cannot open one more
      // connection of its own (it did, ~100 ms after close, with a short backoff); a call still fails fast on a refused connection.
      'grpc.initial_reconnect_backoff_ms': 60_000,
      'grpc.min_reconnect_backoff_ms': 60_000,
      'grpc.max_reconnect_backoff_ms': 60_000,
      'grpc.enable_retries': 0,
      'grpc.use_local_subchannel_pool': 1
    })
    const call = client.makeServerStreamRequest(RPC.stream, (x: Uint8Array) => Buffer.from(x), (x: Buffer) => x, Buffer.alloc(0))
    const a: Attempt = { client, call, connectTimer: null, delivered: false, changed: [], done: false }
    attempt = a
    // The stream itself has no deadline. A peer that never completes the handshake is abandoned by this timer instead.
    a.connectTimer = setTimeout(() => {
      if (client.getChannel().getConnectivityState(false) !== grpc.connectivityState.READY) finish(a, {})
    }, CONNECT_TIMEOUT_MS)
    call.on('data', (bytes: Buffer) => onMessage(a, bytes))
    call.on('end', () => finish(a, {}))
    call.on('error', (err: grpc.ServiceError) => finish(a, err.code === grpc.status.UNIMPLEMENTED ? { state: 'error', error: NOT_TELEMETRY } : {}))
  }

  return {
    get status() {
      return status
    },
    start() {
      if (running) return
      running = true
      failures = 0
      publish({ state: 'waiting', changed: [], error: null })
      connect()
    },
    stop() {
      running = false
      cancelRetry()
      dropAttempt()
      publish({ state: 'off', changed: [], error: null })
    },
    setPort(next) {
      if (next === port) return
      port = next
      failures = 0
      publish({ port })
      if (!running) return
      cancelRetry()
      dropAttempt()
      publish({ state: 'waiting', changed: [], error: null })
      connect()
    },
    setBuild(next) {
      build = next
      publish({ build })
    }
  }
}
