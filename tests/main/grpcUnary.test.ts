import http2 from 'node:http2'
import net from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { messageType, RPC } from '@core/telemetry/schema'
import { callGrpcUnary } from '../../src/main/telemetry/grpcUnary'
import { frameMessage } from '../../src/main/telemetry/grpcWire'
import { FAKE_PASSPHRASE, startFakeGame } from '../../scripts/fake-game-server.mjs'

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

/** a TCP server that accepts and never answers */
async function silentServer(): Promise<{ port: number }> {
  const sockets = new Set<net.Socket>()
  const tcp = net.createServer((s) => {
    sockets.add(s)
    s.resume()
    s.on('error', () => undefined)
  })
  await new Promise<void>((resolve) => tcp.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => {
    for (const s of sockets) s.destroy()
    return closeServer(tcp)
  })
  return { port: (tcp.address() as net.AddressInfo).port }
}

/** a bare HTTP/2 server whose every stream is handed to `onStream` */
async function rawServer(onStream: (stream: http2.ServerHttp2Stream) => void): Promise<{ port: number }> {
  const server = http2.createServer()
  const sockets = new Set<net.Socket>()
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('error', () => undefined)
    socket.on('close', () => sockets.delete(socket))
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
  return { port: (server.address() as net.AddressInfo).port }
}

async function fakeGame(opts?: Parameters<typeof startFakeGame>[0]): Promise<Awaited<ReturnType<typeof startFakeGame>>> {
  const game = await startFakeGame(opts)
  cleanups.push(() => game.stop())
  return game
}

function triggerRequest(action: string, holdMs?: number): Uint8Array {
  const req = messageType('TriggerGameActionRequest')
  return req.encode(req.fromObject(holdMs === undefined ? { action_name: action } : { action_name: action, hold_ms: holdMs })).finish()
}

describe('callGrpcUnary', () => {
  it('lists the fake game default actions', async () => {
    const game = await fakeGame()
    const result = await callGrpcUnary({ port: game.port, path: RPC.list, request: new Uint8Array(0), authorization: 'Bearer ' + FAKE_PASSPHRASE })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const list = messageType('ListTriggerableActionsResponse')
    const actions = (list.toObject(list.decode(result.response)) as { actions: { action_name: string }[] }).actions
    expect(actions.map((a) => a.action_name)).toEqual([
      'v_lights_on',
      'v_lights_off',
      'v_deploy_landing_system',
      'v_retract_landing_system',
      'v_atc_request',
      'v_invoke_ping',
      'v_eject'
    ])
  })

  it('triggers v_lights_on once and gets status OK', async () => {
    const game = await fakeGame()
    const result = await callGrpcUnary({ port: game.port, path: RPC.trigger, request: triggerRequest('v_lights_on'), authorization: 'Bearer ' + FAKE_PASSPHRASE })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const res = messageType('TriggerGameActionResponse')
    expect(res.toObject(res.decode(result.response), { enums: String })).toMatchObject({ status: 'TRIGGER_GAME_ACTION_STATUS_OK' })
    expect(game.triggered).toEqual([{ action: 'v_lights_on', holdMs: null }])
  })

  it('carries hold_ms through to the game', async () => {
    const game = await fakeGame()
    const result = await callGrpcUnary({ port: game.port, path: RPC.trigger, request: triggerRequest('v_invoke_ping', 1500), authorization: 'Bearer ' + FAKE_PASSPHRASE })
    expect(result.ok).toBe(true)
    expect(game.triggered).toEqual([{ action: 'v_invoke_ping', holdMs: 1500 }])
  })

  it('answers unimplemented against a LIVE 4.10 game', async () => {
    const game = await fakeGame({ noActionRpcs: true })
    const list = await callGrpcUnary({ port: game.port, path: RPC.list, request: new Uint8Array(0), authorization: 'Bearer ' + FAKE_PASSPHRASE })
    expect(list).toMatchObject({ ok: false, error: 'unimplemented' })
    const trigger = await callGrpcUnary({ port: game.port, path: RPC.trigger, request: triggerRequest('v_lights_on'), authorization: 'Bearer ' + FAKE_PASSPHRASE })
    expect(trigger).toMatchObject({ ok: false, error: 'unimplemented' })
    expect(game.triggered).toEqual([])
  })

  it('answers refused for a closed port', async () => {
    const probe = net.createServer()
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
    const dead = (probe.address() as net.AddressInfo).port
    await closeServer(probe)
    const result = await callGrpcUnary({ port: dead, path: RPC.list, request: new Uint8Array(0) })
    expect(result).toMatchObject({ ok: false, error: 'refused' })
  })

  it('answers timeout within the bound when the server never answers', async () => {
    const peer = await silentServer()
    const started = Date.now()
    const result = await callGrpcUnary({ port: peer.port, path: RPC.list, request: new Uint8Array(0), timeoutMs: 100 })
    expect(Date.now() - started).toBeLessThan(1000)
    expect(result).toMatchObject({ ok: false, error: 'timeout' })
  })

  it('answers protocol for a non-OK grpc-status other than UNIMPLEMENTED, and for a response without a message', async () => {
    const unavailable = await rawServer((stream) => stream.respond({ ':status': 200, 'content-type': 'application/grpc', 'grpc-status': '14' }, { endStream: true }))
    expect(await callGrpcUnary({ port: unavailable.port, path: RPC.list, request: new Uint8Array(0) })).toMatchObject({ ok: false, error: 'protocol' })

    const empty = await rawServer((stream) => stream.respond({ ':status': 200, 'content-type': 'application/grpc' }, { endStream: true }))
    expect(await callGrpcUnary({ port: empty.port, path: RPC.list, request: new Uint8Array(0) })).toMatchObject({ ok: false, error: 'protocol' })

    const notGrpc = await rawServer((stream) => stream.respond({ ':status': 404, 'content-type': 'text/plain' }, { endStream: true }))
    expect(await callGrpcUnary({ port: notGrpc.port, path: RPC.list, request: new Uint8Array(0) })).toMatchObject({ ok: false, error: 'protocol' })
  })

  it('answers protocol for one complete message without any grpc-status (M2)', async () => {
    const peer = await rawServer((stream) => {
      stream.respond({ ':status': 200, 'content-type': 'application/grpc' })
      stream.end(frameMessage(new Uint8Array([8, 1])))
    })
    expect(await callGrpcUnary({ port: peer.port, path: RPC.trigger, request: triggerRequest('v_lights_on') })).toMatchObject({ ok: false, error: 'protocol' })
  })

  it('answers protocol for one message with status OK followed by a truncated frame (M2)', async () => {
    const peer = await rawServer((stream) => {
      stream.respond({ ':status': 200, 'content-type': 'application/grpc' }, { waitForTrailers: true })
      stream.on('wantTrailers', () => stream.sendTrailers({ 'grpc-status': '0' }))
      const whole = frameMessage(new Uint8Array([8, 1]))
      const cut = frameMessage(new Uint8Array([8, 1, 8, 1])).subarray(0, 7)
      stream.end(Buffer.concat([whole, cut]))
    })
    expect(await callGrpcUnary({ port: peer.port, path: RPC.trigger, request: triggerRequest('v_lights_on') })).toMatchObject({ ok: false, error: 'protocol' })
  })

  it('accepts one complete message with an explicit grpc-status 0 in the trailers', async () => {
    const peer = await rawServer((stream) => {
      stream.respond({ ':status': 200, 'content-type': 'application/grpc' }, { waitForTrailers: true })
      stream.on('wantTrailers', () => stream.sendTrailers({ 'grpc-status': '0' }))
      stream.end(frameMessage(new Uint8Array([8, 1])))
    })
    const result = await callGrpcUnary({ port: peer.port, path: RPC.trigger, request: triggerRequest('v_lights_on') })
    expect(result).toEqual({ ok: true, response: Uint8Array.from([8, 1]) })
  })
})
