import http2 from 'node:http2'
import net from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { RPC } from '@core/telemetry/schema'
import { MAX_MESSAGE_BYTES, openGrpcStream, type GrpcEnd } from '../../src/main/telemetry/grpcStream'
import { FAKE_PASSPHRASE, startFakeGame } from '../../scripts/fake-game-server.mjs'
import { encodeFrame, FLYING } from '../builders/telemetry'

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function until(check: () => boolean): Promise<void> {
  const end = Date.now() + 3000
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await sleep(5)
  }
}

/** a gRPC message: compressed flag, big-endian length, payload */
const message = (payload: number[], flag = 0): Buffer => Buffer.concat([Buffer.from([flag, 0, 0, 0, payload.length]), Buffer.from(payload)])
const OK_HEADERS = { ':status': 200, 'content-type': 'application/grpc' }

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c()
})

function closeServer(server: net.Server | http2.Http2Server): Promise<void> {
  return new Promise<void>((resolve) => {
    server.close(() => resolve())
    ;(server as net.Server & { closeAllConnections?: () => void }).closeAllConnections?.()
  })
}

/** a bare HTTP/2 server whose every stream is handed to `onStream`; counts the sockets that closed */
async function rawServer(onStream: (stream: http2.ServerHttp2Stream) => void): Promise<{ port: number; closed: () => number }> {
  const server = http2.createServer()
  const sockets = new Set<net.Socket>()
  let closed = 0
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('error', () => undefined)
    socket.on('close', () => {
      closed += 1
      sockets.delete(socket)
    })
  })
  server.on('session', (s) => s.on('error', () => undefined))
  server.on('stream', (stream) => {
    stream.on('error', () => undefined)
    onStream(stream as http2.ServerHttp2Stream)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => {
    for (const s of sockets) s.destroy()
    return closeServer(server)
  })
  return { port: (server.address() as net.AddressInfo).port, closed: () => closed }
}

/** a TCP server that never answers; `accepted` counts connections, `closed` the ones that ended */
async function silentServer(): Promise<{ port: number; accepted: () => number; closed: () => number }> {
  let accepted = 0
  let closed = 0
  const sockets = new Set<net.Socket>()
  const tcp = net.createServer((s) => {
    accepted += 1
    sockets.add(s)
    s.resume() // read, so the peer closing is noticed
    s.on('error', () => undefined)
    s.on('close', () => (closed += 1))
  })
  await new Promise<void>((resolve) => tcp.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => {
    for (const s of sockets) s.destroy()
    return closeServer(tcp)
  })
  return { port: (tcp.address() as net.AddressInfo).port, accepted: () => accepted, closed: () => closed }
}

function open(port: number, opts?: { connectTimeoutMs?: number; authorization?: string | null }): { messages: number[][]; ends: GrpcEnd[]; close(): void } {
  const messages: number[][] = []
  const ends: GrpcEnd[] = []
  const stream = openGrpcStream(port, RPC.stream, { onMessage: (b) => messages.push([...b]), onEnd: (e) => ends.push(e) }, opts)
  cleanups.push(() => stream.close())
  return { messages, ends, close: () => stream.close() }
}

describe('openGrpcStream', () => {
  it('receives the messages the fake game pushes', async () => {
    const game = await startFakeGame()
    cleanups.push(() => game.stop())
    const got: Uint8Array[] = []
    const stream = openGrpcStream(game.port, RPC.stream, { onMessage: (b) => got.push(Uint8Array.from(b)), onEnd() {} }, { authorization: 'Bearer ' + FAKE_PASSPHRASE })
    cleanups.push(() => stream.close())
    await until(() => game.streams === 1)
    game.push(FLYING)
    game.push(FLYING)
    await until(() => got.length === 2)
    expect([...got[0]!]).toEqual([...encodeFrame(FLYING)])
  })

  it('reports a clean end when the game ends the stream', async () => {
    const game = await startFakeGame()
    cleanups.push(() => game.stop())
    const r = open(game.port, { authorization: 'Bearer ' + FAKE_PASSPHRASE })
    await until(() => game.streams === 1)
    game.endStreams()
    await until(() => r.ends.length === 1)
    expect(r.ends).toEqual([{ kind: 'ended' }])
  })

  it('sends the passphrase as authorization metadata, and ends with UNAUTHENTICATED when the game refuses it', async () => {
    const game = await startFakeGame()
    cleanups.push(() => game.stop())
    const r = open(game.port, { authorization: 'Bearer wrong' })
    await until(() => r.ends.length === 1)
    expect(r.ends).toEqual([{ kind: 'status', grpcStatus: 16 }])
    expect(game.authorizations).toEqual(['Bearer wrong'])
    const none = open(game.port)
    await until(() => none.ends.length === 1)
    expect(game.authorizations).toEqual(['Bearer wrong', null])
  })

  it('reassembles a message split across chunks and splits two messages sent in one chunk', async () => {
    const whole = message([1, 2, 3, 4, 5])
    const packed = Buffer.concat([message([9]), message([8, 7])])
    const server = await rawServer((stream) => {
      stream.respond(OK_HEADERS)
      stream.write(whole.subarray(0, 3))
      setTimeout(() => stream.write(whole.subarray(3, 7)), 15)
      setTimeout(() => stream.write(whole.subarray(7)), 30)
      setTimeout(() => stream.write(packed), 45)
    })
    const r = open(server.port)
    await until(() => r.messages.length === 3)
    expect(r.messages).toEqual([[1, 2, 3, 4, 5], [9], [8, 7]])
    expect(r.ends).toEqual([])
  })

  it('surfaces UNIMPLEMENTED from a trailers-only response', async () => {
    const server = await rawServer((stream) => stream.respond({ ...OK_HEADERS, 'grpc-status': '12' }, { endStream: true }))
    const r = open(server.port)
    await until(() => r.ends.length === 1)
    expect(r.ends).toEqual([{ kind: 'status', grpcStatus: 12 }])
  })

  it('surfaces a status sent in the trailers', async () => {
    const server = await rawServer((stream) => {
      stream.respond(OK_HEADERS, { waitForTrailers: true })
      stream.on('wantTrailers', () => stream.sendTrailers({ 'grpc-status': '14' }))
      stream.end(message([1]))
    })
    const r = open(server.port)
    await until(() => r.ends.length === 1)
    expect(r.messages).toEqual([[1]])
    expect(r.ends).toEqual([{ kind: 'status', grpcStatus: 14 }])
  })

  it('treats a compressed message as a bad message', async () => {
    const server = await rawServer((stream) => {
      stream.respond(OK_HEADERS)
      stream.write(message([1], 1))
    })
    const r = open(server.port)
    await until(() => r.ends.length === 1)
    expect(r.ends).toEqual([{ kind: 'bad-message' }])
  })

  it('reports not-grpc for an HTTP/2 answer that is not gRPC', async () => {
    const server = await rawServer((stream) => stream.respond({ ':status': 404, 'content-type': 'text/plain' }, { endStream: true }))
    const r = open(server.port)
    await until(() => r.ends.length === 1)
    expect(r.ends).toEqual([{ kind: 'not-grpc' }])
  })

  it('does not throw for a plain TCP server that is not HTTP/2, and for a refused port', async () => {
    const open_: net.Socket[] = []
    const tcp = net.createServer((s) => {
      open_.push(s)
      s.on('error', () => undefined)
      s.end('HTTP/1.1 400 Bad Request\r\n\r\n')
    })
    await new Promise<void>((resolve) => tcp.listen(0, '127.0.0.1', resolve))
    cleanups.push(() => {
      for (const s of open_) s.destroy()
      return closeServer(tcp)
    })
    const a = open((tcp.address() as net.AddressInfo).port)
    await until(() => a.ends.length === 1)
    expect(a.ends).toEqual([{ kind: 'not-grpc' }])

    const probe = net.createServer()
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
    const dead = (probe.address() as net.AddressInfo).port
    await closeServer(probe)
    const b = open(dead)
    await until(() => b.ends.length === 1)
    expect(b.ends).toEqual([{ kind: 'refused' }])
  })

  it('gives up on a peer that accepts the connection and never answers', async () => {
    const peer = await silentServer()
    const r = open(peer.port, { connectTimeoutMs: 60 })
    await until(() => r.ends.length === 1)
    expect(r.ends).toEqual([{ kind: 'refused' }])
    await until(() => peer.closed() === 1)
  })

  it('has no deadline once the stream is open', async () => {
    const server = await rawServer((stream) => {
      stream.respond(OK_HEADERS)
      stream.write(message([1]))
      setTimeout(() => stream.write(message([2])), 150)
    })
    const r = open(server.port, { connectTimeoutMs: 50 })
    await until(() => r.messages.length === 2)
    expect(r.ends).toEqual([])
  })

  it('close() during connect: no handler is called and the socket is closed', async () => {
    const peer = await silentServer()
    const r = open(peer.port, { connectTimeoutMs: 80 })
    await until(() => peer.accepted() === 1)
    r.close()
    await until(() => peer.closed() === 1)
    await sleep(200) // longer than the connect timeout
    expect(r.ends).toEqual([])
    expect(r.messages).toEqual([])
    expect(peer.accepted()).toBe(1)
  })

  it('close() after messages: nothing more is delivered and the server sees the socket close', async () => {
    const later: { send?: () => void } = {}
    const server = await rawServer((stream) => {
      stream.respond(OK_HEADERS)
      stream.write(message([1]))
      later.send = () => stream.write(message([2]))
    })
    const r = open(server.port)
    await until(() => r.messages.length === 1)
    r.close()
    await until(() => server.closed() === 1)
    later.send?.()
    await sleep(60)
    expect(r.messages).toEqual([[1]])
    expect(r.ends).toEqual([])
  })

  it('ends the stream at once when a message declares a length above the limit', async () => {
    const server = await rawServer((stream) => {
      stream.respond(OK_HEADERS)
      stream.write(Buffer.from([0, 0x7f, 0xff, 0xff, 0xff, 1, 2, 3])) // only the prefix and a few bytes of the "body"
    })
    const r = open(server.port)
    await until(() => r.ends.length === 1)
    expect(r.ends).toEqual([{ kind: 'bad-message' }])
    expect(r.messages).toEqual([])
  })

  it('still passes a large message that is within the limit', async () => {
    const size = 256 * 1024
    expect(size).toBeLessThan(MAX_MESSAGE_BYTES)
    const body = Buffer.alloc(size, 7)
    const prefix = Buffer.from([0, 0, 0, 0, 0])
    prefix.writeUInt32BE(size, 1)
    const server = await rawServer((stream) => {
      stream.respond(OK_HEADERS)
      stream.write(Buffer.concat([prefix, body]))
    })
    const r = open(server.port)
    await until(() => r.messages.length === 1)
    expect(r.messages[0]!.length).toBe(size)
    expect(r.ends).toEqual([])
  })
})
