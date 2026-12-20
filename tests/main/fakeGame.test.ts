import * as grpc from '@grpc/grpc-js'
import { describe, expect, it } from 'vitest'
import { normalise } from '@core/telemetry/normalise'
import { messageType, RPC } from '@core/telemetry/schema'
import { FAKE_PASSPHRASE, startFakeGame } from '../../scripts/fake-game-server.mjs'
import { FLYING } from '../builders/telemetry'

const identity = (b: Uint8Array): Buffer => Buffer.from(b)

/** the metadata the game expects: the fake game's passphrase */
function auth(passphrase: string | null = FAKE_PASSPHRASE): grpc.Metadata {
  const md = new grpc.Metadata()
  if (passphrase !== null) md.set('authorization', `Bearer ${passphrase}`)
  return md
}

function client(port: number): grpc.Client {
  return new grpc.Client(`127.0.0.1:${port}`, grpc.credentials.createInsecure())
}

/** opens TelemetryStream and hands every raw message to `onFrame` */
function rawStream(port: number, onFrame: (bytes: Uint8Array) => void): grpc.ClientReadableStream<Buffer> {
  const call = client(port).makeServerStreamRequest(RPC.stream, identity, identity, Buffer.alloc(0), auth())
  call.on('data', (b: Buffer) => onFrame(b))
  call.on('error', () => undefined)
  return call
}

function unary(port: number, path: string, request: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    client(port).makeUnaryRequest(path, identity, identity, request, auth(), (err, res) => (err ? reject(err) : resolve(res as Buffer)))
  })
}

async function trigger(port: number, action: string): Promise<{ status: string }> {
  const req = messageType('TriggerGameActionRequest')
  const res = messageType('TriggerGameActionResponse')
  const bytes = await unary(port, RPC.trigger, Buffer.from(req.encode(req.fromObject({ action_name: action })).finish()))
  return res.toObject(res.decode(bytes), { enums: String }) as { status: string }
}

async function until(check: () => boolean): Promise<void> {
  const end = Date.now() + 5000
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 10))
  }
}

describe('fake game server', () => {
  it('streams pushed frames to a client', async () => {
    const game = await startFakeGame()
    const frames: Uint8Array[] = []
    const call = rawStream(game.port, (b) => frames.push(b))
    await until(() => game.streams === 1)
    game.push(FLYING)
    await until(() => frames.length === 1)
    expect(normalise(frames[0]!).ship!.speed).toBe(217)
    call.cancel()
    await game.stop()
  })

  it('records triggers and answers the status set for them', async () => {
    const game = await startFakeGame()
    game.setReply('v_eject', 3)
    expect(await trigger(game.port, 'v_lights_on')).toMatchObject({ status: 'TRIGGER_GAME_ACTION_STATUS_OK' })
    expect(await trigger(game.port, 'v_eject')).toMatchObject({ status: 'TRIGGER_GAME_ACTION_STATUS_MAP_INACTIVE' })
    expect(await trigger(game.port, 'v_eject')).toMatchObject({ status: 'TRIGGER_GAME_ACTION_STATUS_MAP_INACTIVE' })
    expect(game.triggered.map((t) => t.action)).toEqual(['v_lights_on', 'v_eject', 'v_eject'])
    await game.stop()
  })

  it('answers UNIMPLEMENTED for actions as LIVE 4.10 does', async () => {
    const game = await startFakeGame({ noActionRpcs: true })
    await expect(trigger(game.port, 'v_lights_on')).rejects.toMatchObject({ code: grpc.status.UNIMPLEMENTED })
    await game.stop()
  })

  it('lists the actions it was given, and ends streams on request and on stop', async () => {
    const game = await startFakeGame({ actions: [{ action_name: 'v_x', category: 'c', holdable: true }] })
    const list = messageType('ListTriggerableActionsResponse')
    const bytes = await unary(game.port, RPC.list, Buffer.alloc(0))
    expect(list.toObject(list.decode(bytes)).actions).toEqual([{ action_name: 'v_x', category: 'c', holdable: true }])

    const call = rawStream(game.port, () => undefined)
    let ended = false
    call.on('end', () => (ended = true))
    await until(() => game.streams === 1)
    game.endStreams()
    await until(() => ended && game.streams === 0)
    rawStream(game.port, () => undefined)
    await until(() => game.streams === 1)
    await game.stop()
    expect(game.streams).toBe(0)
  })
})
