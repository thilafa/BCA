import * as grpc from '@grpc/grpc-js'
import net from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import type { FlightStatus, TelemetryFrame } from '@shared/telemetry'
import { BACKOFF_AFTER, createTelemetryReader, type TelemetryReader } from '../../src/main/telemetry/reader'
import { startFakeGame } from '../../scripts/fake-game-server.mjs'
import { encodeFrame, FLYING, withUnknownField } from '../builders/telemetry'

const fast = { retryMs: 30, backoffMs: 120 }
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

async function until(check: () => boolean): Promise<void> {
  const end = Date.now() + 3000
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await sleep(5)
  }
}

function listen(server: net.Server): Promise<number> {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as net.AddressInfo).port)))
}
const sockets = new Set<net.Socket>()
/** closes the server and drops whatever is still connected, so the close cannot wait on a peer */
const close = (server: net.Server): Promise<void> =>
  new Promise((resolve) => {
    server.close(() => resolve())
    for (const s of sockets) s.destroy()
  })
const track = (s: net.Socket): void => {
  sockets.add(s)
  s.on('error', () => undefined)
  s.on('close', () => sockets.delete(s))
}

async function freePort(): Promise<number> {
  const server = net.createServer()
  const port = await listen(server)
  await close(server)
  return port
}

/** A TCP server that accepts every connection and destroys it, recording when each one arrived. */
async function slammingServer(): Promise<{ port: number; times: number[]; stop(): Promise<void> }> {
  const times: number[] = []
  const server = net.createServer((s) => {
    times.push(Date.now())
    track(s)
    s.destroy()
  })
  const port = await listen(server)
  return { port, times, stop: () => close(server) }
}

const readers: TelemetryReader[] = []
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const r of readers.splice(0)) r.stop()
  for (const c of cleanups.splice(0)) await c()
})

function make(port: number): { r: TelemetryReader; seen: FlightStatus[]; frames: TelemetryFrame[]; raw: Uint8Array[] } {
  const seen: FlightStatus[] = []
  const frames: TelemetryFrame[] = []
  const raw: Uint8Array[] = []
  const r = createTelemetryReader({ port, onFrame: (f) => frames.push(f), onStatus: (s) => seen.push(s), onRaw: (b) => raw.push(b), ...fast })
  readers.push(r)
  return { r, seen, frames, raw }
}

async function fakeGame(opts?: Parameters<typeof startFakeGame>[0]): Promise<Awaited<ReturnType<typeof startFakeGame>>> {
  const game = await startFakeGame(opts)
  cleanups.push(() => game.stop())
  return game
}

describe('telemetry reader', () => {
  it('goes waiting → connected and delivers frames', async () => {
    const game = await fakeGame()
    const { r, seen, frames, raw } = make(game.port)
    expect(r.status.state).toBe('off')
    r.start()
    await until(() => game.streams === 1)
    game.push(FLYING)
    await until(() => frames.length === 1)
    expect(seen.map((s) => s.state)).toEqual(['waiting', 'connected'])
    expect(frames[0]!.ship!.speed).toBe(217)
    expect(raw).toHaveLength(1)
    expect(r.status).toMatchObject({ state: 'connected', port: game.port, build: null, changed: [], error: null })
    r.stop()
    expect(r.status.state).toBe('off')
  })

  it('waits quietly when nothing listens, then connects when the game appears', async () => {
    const port = await freePort()
    const { r, seen } = make(port)
    r.start()
    await sleep(150)
    expect(seen.map((s) => s.state)).toEqual(['waiting'])
    expect(r.status.error).toBeNull()
    const game = await fakeGame({ port })
    await until(() => game.streams === 1)
    game.push(FLYING)
    await until(() => r.status.state === 'connected')
  })

  it('returns to waiting when the game ends the stream, and reconnects', async () => {
    const game = await fakeGame()
    const { r, frames } = make(game.port)
    r.start()
    await until(() => game.streams === 1)
    game.push(FLYING)
    await until(() => r.status.state === 'connected')
    game.endStreams()
    await until(() => r.status.state === 'waiting')
    await until(() => game.streams === 1)
    game.push(FLYING)
    await until(() => frames.length === 2 && r.status.state === 'connected')
  })

  it('reports schema-mismatch, names the message, and keeps delivering', async () => {
    const game = await fakeGame()
    const { r, frames } = make(game.port)
    r.start()
    await until(() => game.streams === 1)
    game.pushRaw(withUnknownField(encodeFrame(FLYING), ['vehicle', 'state', 'flight', 'instruments'], 42))
    await until(() => frames.length === 1)
    expect(r.status).toMatchObject({ state: 'schema-mismatch', changed: ['VehicleFlightInstruments'], error: null })
    expect(frames[0]!.ship!.speed).toBeNull()
    expect(frames[0]!.ship!.lights).toBe(true)
    // a clean frame afterwards still flows and keeps the mismatch seen on this connection
    game.push(FLYING)
    await until(() => frames.length === 2)
    expect(frames[1]!.ship!.speed).toBe(217)
    expect(r.status).toMatchObject({ state: 'schema-mismatch', changed: ['VehicleFlightInstruments'] })
  })

  it('reports an error for a port that is not telemetry', async () => {
    let hits = 0
    const http = net.createServer((s) => {
      hits += 1
      track(s)
      s.end('HTTP/1.1 400\r\n\r\n')
    })
    const httpPort = await listen(http)
    cleanups.push(() => close(http))
    const a = make(httpPort)
    a.r.start()
    await until(() => hits >= 1)
    await sleep(60)
    expect(['error', 'waiting']).toContain(a.r.status.state)
    a.r.stop()

    const server = new grpc.Server()
    const grpcPort = await new Promise<number>((resolve, reject) =>
      server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (err, p) => (err ? reject(err) : resolve(p)))
    )
    cleanups.push(() => Promise.resolve(server.forceShutdown()))
    const b = make(grpcPort)
    b.r.start()
    await until(() => b.r.status.state === 'error')
    expect(b.r.status.error).toBe('NOT A TELEMETRY SERVICE')
  })

  it('reports UNREADABLE FRAMES for garbage stream messages, then retries', async () => {
    const game = await fakeGame()
    const { r, frames } = make(game.port)
    r.start()
    await until(() => game.streams === 1)
    game.pushRaw(new Uint8Array([255, 255, 255, 255]))
    await until(() => r.status.state === 'error')
    expect(r.status.error).toBe('UNREADABLE FRAMES')
    expect(frames).toHaveLength(0)
    await until(() => game.streams === 1) // the dropped stream was reopened
    game.push(FLYING)
    await until(() => r.status.state === 'connected')
    expect(r.status.error).toBeNull()
  })

  it('backs off after BACKOFF_AFTER failures and setPort resets it', async () => {
    const slow = { retryMs: 80, backoffMs: 500 } // far enough apart to tell a retry from the backoff
    const dead = await slammingServer()
    const other = await slammingServer()
    cleanups.push(dead.stop, other.stop)
    const r = createTelemetryReader({ port: dead.port, onFrame() {}, onStatus() {}, ...slow })
    readers.push(r)
    r.start()
    const longGap = (): number => dead.times.findIndex((t, i) => i > 0 && t - dead.times[i - 1]! >= slow.backoffMs * 0.6)
    await until(() => longGap() >= 0)
    // one connection per attempt: BACKOFF_AFTER of them retryMs apart, then the long wait
    expect(longGap()).toBe(BACKOFF_AFTER)
    expect(dead.times[BACKOFF_AFTER - 1]! - dead.times[0]!).toBeGreaterThanOrEqual((BACKOFF_AFTER - 1) * slow.retryMs)

    // now waiting out a backoff: a new port connects at once and the attempts are retryMs apart again
    const before = Date.now()
    r.setPort(other.port)
    await until(() => other.times.length >= 1)
    expect(other.times[0]! - before).toBeLessThan(slow.retryMs)
    expect(r.status.port).toBe(other.port)
    await sleep(slow.retryMs * 5)
    expect(other.times.filter((t) => t - other.times[0]! < slow.backoffMs * 0.6).length).toBeGreaterThanOrEqual(3)
  })

  it('stop cancels a pending retry, and start works again afterwards', async () => {
    const server = await slammingServer()
    cleanups.push(server.stop)
    const { r } = make(server.port)
    r.start()
    await until(() => server.times.length >= 1)
    r.stop()
    const count = server.times.length
    await sleep(fast.retryMs * 3)
    expect(server.times.length).toBe(count)
    expect(r.status.state).toBe('off')
    r.start()
    await until(() => server.times.length > count)
    expect(r.status.state).toBe('waiting')
  })

  it('fires onStatus only when something changed, and carries the build and port', async () => {
    const game = await fakeGame()
    const { r, seen } = make(game.port)
    r.start()
    r.setBuild('5.0.1')
    r.setBuild('5.0.1')
    r.setPort(game.port)
    await until(() => game.streams === 1)
    game.push(FLYING)
    game.push(FLYING)
    await until(() => r.status.state === 'connected')
    await sleep(30)
    expect(seen.map((s) => [s.state, s.build])).toEqual([
      ['waiting', null],
      ['waiting', '5.0.1'],
      ['connected', '5.0.1']
    ])
    expect(seen.every((s) => s.port === game.port)).toBe(true)
  })
})
