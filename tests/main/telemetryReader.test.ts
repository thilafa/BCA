import * as grpc from '@grpc/grpc-js'
import net from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { parseProductVersion, parseServicesPort } from '@core/log/servicesLine'
import type { FlightStatus, TelemetryFrame } from '@shared/telemetry'
import { BACKOFF_AFTER, GAME_HAS_NO_PASSPHRASE, NO_PASSPHRASE, WRONG_PASSPHRASE, createTelemetryReader, type TelemetryReader } from '../../src/main/telemetry/reader'
import { FAKE_PASSPHRASE, startFakeGame } from '../../scripts/fake-game-server.mjs'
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

function listen(server: net.Server, at = 0): Promise<number> {
  return new Promise((resolve) => server.listen(at, '127.0.0.1', () => resolve((server.address() as net.AddressInfo).port)))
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
async function slammingServer(at = 0): Promise<{ port: number; times: number[]; stop(): Promise<void> }> {
  const times: number[] = []
  const server = net.createServer((s) => {
    times.push(Date.now())
    track(s)
    s.destroy()
  })
  const port = await listen(server, at)
  return { port, times, stop: () => close(server) }
}

/** A TCP server that accepts and keeps every connection without answering; counts connections opened and still open. */
async function holdingServer(): Promise<{ port: number; opened(): number; open(): number; stop(): Promise<void> }> {
  let opened = 0
  let open = 0
  const server = net.createServer((s) => {
    opened += 1
    open += 1
    track(s)
    s.resume() // read, so the peer closing is noticed
    s.on('close', () => (open -= 1))
  })
  const port = await listen(server)
  return { port, opened: () => opened, open: () => open, stop: () => close(server) }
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
  const r = createTelemetryReader({ port, passphrase: () => FAKE_PASSPHRASE, onFrame: (f) => frames.push(f), onStatus: (s) => seen.push(s), onRaw: (b) => raw.push(b), ...fast })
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

  it('stays connected when an unknown field is in a message BCA does not read', async () => {
    const game = await fakeGame()
    const { r, frames } = make(game.port)
    r.start()
    await until(() => game.streams === 1)
    game.pushRaw(withUnknownField(encodeFrame(FLYING), ['vehicle', 'state', 'flight'], 99))
    await until(() => frames.length === 1)
    expect(r.status).toMatchObject({ state: 'connected', changed: [], error: null })
    expect(frames[0]!.changed).toEqual([])
    expect(frames[0]!.ship).toMatchObject({ speed: 217, g: 1.5, lights: true })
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
    await until(() => a.r.status.state === 'error')
    expect(a.r.status).toMatchObject({ state: 'error', error: 'NOT A TELEMETRY SERVICE' })
    const first = hits
    await until(() => hits > first) // the reader keeps retrying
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
    const { r, seen, frames } = make(game.port)
    r.start()
    await until(() => game.streams === 1)
    game.pushRaw(new Uint8Array([255, 255, 255, 255]))
    await until(() => seen.some((s) => s.state === 'error')) // recorded, not polled: the state may move on at once
    expect(seen.find((s) => s.state === 'error')!.error).toBe('UNREADABLE FRAMES')
    expect(frames).toHaveLength(0)
    await until(() => game.streams === 0) // the dead call is gone, so streams === 1 below is the reopened one
    await until(() => game.streams === 1)
    await until(() => {
      game.push(FLYING)
      return r.status.state === 'connected'
    })
    expect(r.status.error).toBeNull()
  })

  it('backs off after BACKOFF_AFTER failures and setPort resets it', async () => {
    const slow = { retryMs: 80, backoffMs: 500 } // far enough apart to tell a retry from the backoff
    const dead = await slammingServer()
    const other = await slammingServer()
    cleanups.push(dead.stop, other.stop)
    const r = createTelemetryReader({ port: dead.port, passphrase: () => FAKE_PASSPHRASE, onFrame() {}, onStatus() {}, ...slow })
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
    await sleep(fast.retryMs * 10)
    expect(server.times.length).toBe(count)
    expect(r.status.state).toBe('off')
    r.start()
    await until(() => server.times.length > count)
    expect(r.status.state).toBe('waiting')
  })

  it('opens no socket after stop: not after a failed attempt, not during one, not when a listener appears later', async () => {
    // after a failed attempt, with a long watch window
    const slam = await slammingServer()
    cleanups.push(slam.stop)
    const a = make(slam.port)
    a.r.start()
    await until(() => slam.times.length >= 1)
    a.r.stop()
    const slamCount = slam.times.length
    await sleep(fast.backoffMs * 3)
    expect(slam.times.length).toBe(slamCount)

    // during an attempt: the peer holds the connection and never answers
    const hold = await holdingServer()
    cleanups.push(hold.stop)
    const b = make(hold.port)
    b.r.start()
    await until(() => hold.opened() === 1)
    b.r.stop()
    await until(() => hold.open() === 0) // the connection was closed by the reader
    await sleep(fast.backoffMs * 3)
    expect(hold.opened()).toBe(1)

    // a listener that appears on the port after stop never sees a connection
    const port = await freePort()
    const c = make(port)
    c.r.start()
    await sleep(fast.retryMs * 3)
    c.r.stop()
    const late = await slammingServer(port)
    cleanups.push(late.stop)
    await sleep(fast.backoffMs * 3)
    expect(late.times).toEqual([])
  })

  it('abandons a peer that accepts the connection and never answers, then retries', async () => {
    const hold = await holdingServer()
    cleanups.push(hold.stop)
    const seen: FlightStatus[] = []
    const r = createTelemetryReader({ port: hold.port, passphrase: () => FAKE_PASSPHRASE, onFrame() {}, onStatus: (s) => seen.push(s), ...fast, connectTimeoutMs: 60 })
    readers.push(r)
    r.start()
    await until(() => hold.opened() >= 2)
    expect(seen.map((s) => s.state)).toEqual(['waiting'])
    expect(r.status.error).toBeNull()
  })

  it('never has two attempts at once when onStatus moves the reader', async () => {
    const a = await holdingServer()
    const b = await holdingServer()
    cleanups.push(a.stop, b.stop)
    let moved = false
    const seen: FlightStatus[] = []
    const r = createTelemetryReader({
      passphrase: () => FAKE_PASSPHRASE,
      port: a.port,
      onFrame() {},
      onStatus: (s) => {
        seen.push(s)
        if (!moved) {
          moved = true
          r.setPort(b.port)
        }
      },
      ...fast
    })
    readers.push(r)
    r.start()
    await until(() => b.opened() >= 1)
    await sleep(fast.retryMs * 3)
    expect(a.opened()).toBe(0)
    expect(b.opened()).toBe(1)
    expect(b.open()).toBe(1)
    expect(seen.map((s) => [s.state, s.port])).toEqual([
      ['waiting', a.port],
      ['waiting', b.port]
    ])
  })

  it('publishes one status when setPort moves a running reader', async () => {
    const a = await holdingServer()
    const b = await holdingServer()
    cleanups.push(a.stop, b.stop)
    const { r, seen } = make(a.port)
    r.start()
    await until(() => a.opened() === 1)
    r.setPort(b.port)
    await until(() => b.opened() === 1)
    expect(seen.map((s) => [s.state, s.port])).toEqual([
      ['waiting', a.port],
      ['waiting', b.port]
    ])
    await until(() => a.open() === 0)
  })

  it('ignores a port that is not an integer in 1..65535', async () => {
    const a = await holdingServer()
    cleanups.push(a.stop)
    const { r, seen } = make(a.port)
    r.start()
    await until(() => a.opened() === 1)
    const before = r.status
    for (const bad of [0, 70000, NaN, -1, 2.5, Infinity]) r.setPort(bad)
    await sleep(fast.retryMs * 3)
    expect(r.status).toBe(before)
    expect(seen).toHaveLength(1)
    expect(a.opened()).toBe(1)
    expect(a.open()).toBe(1)
  })

  it('survives callbacks that throw', async () => {
    const game = await fakeGame()
    let frames = 0
    let raws = 0
    let statuses = 0
    const r = createTelemetryReader({
      passphrase: () => FAKE_PASSPHRASE,
      port: game.port,
      onFrame: () => {
        frames += 1
        throw new Error('onFrame')
      },
      onStatus: () => {
        statuses += 1
        throw new Error('onStatus')
      },
      onRaw: () => {
        raws += 1
        throw new Error('onRaw')
      },
      ...fast
    })
    readers.push(r)
    r.start()
    await until(() => game.streams === 1)
    game.push(FLYING)
    game.push(FLYING)
    await until(() => frames === 2)
    expect(raws).toBe(2)
    expect(statuses).toBeGreaterThanOrEqual(2)
    expect(r.status.state).toBe('connected')
  })

  it('does not deliver a frame to onFrame after onStatus stopped the reader', async () => {
    const game = await fakeGame()
    let frames = 0
    const r = createTelemetryReader({
      passphrase: () => FAKE_PASSPHRASE,
      port: game.port,
      onFrame: () => (frames += 1),
      onStatus: (s) => {
        if (s.state === 'connected') r.stop()
      },
      ...fast
    })
    readers.push(r)
    r.start()
    await until(() => game.streams === 1)
    game.push(FLYING)
    await until(() => r.status.state === 'off')
    await sleep(40)
    expect(frames).toBe(0)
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

  it('opens no connection while it was never started, even when the log names a port and a build', async () => {
    const holder = await holdingServer()
    cleanups.push(() => holder.stop())
    const { r, seen } = make(holder.port)
    r.setPort(await freePort())
    r.setPort(holder.port)
    r.setBuild('5.0.1')
    await sleep(fast.retryMs * 3)
    expect(holder.opened()).toBe(0)
    expect(r.status).toMatchObject({ state: 'off', port: holder.port, build: '5.0.1' })
    expect(seen.every((s) => s.state === 'off')).toBe(true)
  })

  it('connects to the port and build a Game.log line names', async () => {
    const game = await fakeGame()
    // the reader starts on a port nothing listens on; the log then says where the game really is
    const { r, frames } = make(await freePort())
    r.start()
    const portLine = `<2026-12-04T19:03:50.332Z> [Notice] <GameTelemetry> Local services server is running on 127.0.0.1:${game.port}`
    const versionLine = '<2026-12-04T19:03:49.000Z> ProductVersion: 5.0.203.46557'
    const port = parseServicesPort(portLine)
    const build = parseProductVersion(versionLine)
    expect(port).toBe(game.port)
    r.setBuild(build)
    r.setPort(port!)
    await until(() => game.streams === 1)
    game.push(FLYING)
    await until(() => r.status.state === 'connected' && frames.length === 1)
    expect(r.status).toMatchObject({ state: 'connected', port: game.port, build: '5.0.203.46557' })
  })

  describe('passphrase', () => {
    function withPassphrase(port: number, current: { value: string | null }): { r: TelemetryReader; seen: FlightStatus[] } {
      const seen: FlightStatus[] = []
      const r = createTelemetryReader({ port, passphrase: () => current.value, onFrame() {}, onStatus: (s) => seen.push(s), ...fast })
      readers.push(r)
      return { r, seen }
    }

    it('sends it as authorization metadata on the stream', async () => {
      const game = await fakeGame()
      const { r } = make(game.port)
      r.start()
      await until(() => game.streams === 1)
      expect(game.authorizations).toEqual([`Bearer ${FAKE_PASSPHRASE}`])
    })

    it('dials nothing without one, says so, and connects as soon as one is set', async () => {
      const game = await fakeGame()
      const current: { value: string | null } = { value: null }
      const { r } = withPassphrase(game.port, current)
      r.start()
      await sleep(fast.retryMs * 4)
      expect(game.authorizations).toEqual([])
      expect(r.status).toMatchObject({ state: 'error', error: NO_PASSPHRASE })
      current.value = FAKE_PASSPHRASE
      r.passphraseChanged()
      await until(() => game.streams === 1)
    })

    it('never sends a refused passphrase again, and connects when the profile holds a new one (Regenerate)', async () => {
      const game = await fakeGame()
      const current: { value: string | null } = { value: 'old-one' }
      const { r } = withPassphrase(game.port, current)
      r.start()
      await until(() => r.status.error === WRONG_PASSPHRASE)
      await sleep(fast.retryMs * 5)
      expect(game.authorizations).toEqual(['Bearer old-one'])
      current.value = FAKE_PASSPHRASE
      await until(() => game.streams === 1)
      expect(game.authorizations).toEqual(['Bearer old-one', `Bearer ${FAKE_PASSPHRASE}`])
    })

    it('stops on a Regenerate in the game until the new passphrase is there', async () => {
      const game = await fakeGame()
      const current: { value: string | null } = { value: FAKE_PASSPHRASE }
      const { r } = withPassphrase(game.port, current)
      r.start()
      await until(() => game.streams === 1)
      game.push(FLYING)
      await until(() => r.status.state === 'connected')
      game.regenerate('brand-new')
      await until(() => r.status.error === WRONG_PASSPHRASE)
      const sent = game.authorizations.length
      await sleep(fast.retryMs * 4)
      expect(game.authorizations).toHaveLength(sent)
      current.value = 'brand-new'
      await until(() => game.streams === 1)
    })

    it('reports a game that has no passphrase yet, and keeps trying', async () => {
      const game = await fakeGame({ passphrase: null })
      const { r } = make(game.port)
      r.start()
      await until(() => r.status.error === GAME_HAS_NO_PASSPHRASE)
      await until(() => game.authorizations.length >= 2)
      expect(r.status.state).toBe('error')
    })
  })
})
