import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRecorder, readRecording } from '../../src/main/telemetry/recorder'
import { readReplay } from '../../scripts/fake-game-server.mjs'
import { messageType } from '@core/telemetry/schema'
import { unknownMessages } from '@core/telemetry/unknownFields'
import { encodeFrame, FLYING, FLYING_50, over, withUnknownField } from '../builders/telemetry'

// spy on appendFileSync while keeping the rest of node:fs real
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return { ...actual, appendFileSync: vi.fn(actual.appendFileSync) }
})

let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-recorder-'))
  file = join(dir, 'rec.jsonl')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const ON_FOOT = { actor: { state: { locomotion: 'ACTOR_LOCOMOTION_STATE_ON_FOOT' }, vitals: { heart_rate: 70 } } }
const frames = [encodeFrame(FLYING), encodeFrame(FLYING_50), encodeFrame(ON_FOOT)]
const decoded = (bytes: Uint8Array) => {
  const type = messageType('TelemetryStreamResponse')
  return type.toObject(type.decode(bytes), { defaults: false, enums: String, longs: Number }) as Record<string, unknown>
}

describe('telemetry recorder', () => {
  it('writes and reads back frames in order with their offsets', async () => {
    const rec = createRecorder(file)
    for (const f of frames) rec.write(f)
    await rec.close()
    const back = readRecording(file)
    expect(back.map((f) => [...f.b])).toEqual(frames.map((f) => [...f]))
    expect(back[0]!.t).toBe(0)
    for (let i = 1; i < back.length; i++) expect(back[i]!.t).toBeGreaterThanOrEqual(back[i - 1]!.t)
  })

  it('skips a broken line', async () => {
    const rec = createRecorder(file)
    rec.write(frames[0]!)
    rec.write(frames[1]!)
    await rec.close()
    appendFileSync(file, 'not json\n{"t":"x","b":1}\n')
    expect(readRecording(file).map((f) => [...f.b])).toEqual([[...frames[0]!], [...frames[1]!]])
  })

  it('writes the lines the fake game server replays', async () => {
    const rec = createRecorder(file)
    for (const f of frames) rec.write(f)
    await rec.close()
    const replay = readReplay(readFileSync(file, 'utf8'))
    expect(replay.map((f) => [...f.bytes])).toEqual(frames.map((f) => [...f]))
    expect(replay.map((f) => f.at)).toEqual(readRecording(file).map((f) => f.t))
  })

  it('writes every frame in order after close()', async () => {
    const rec = createRecorder(file)
    const many = Array.from({ length: 50 }, (_, i) => encodeFrame(over(FLYING, { speed: i })))
    for (const f of many) rec.write(f)
    await rec.close()
    const back = readRecording(file)
    expect(back).toHaveLength(50)
    expect(back.map((f) => [...f.b])).toEqual(many.map((f) => [...f]))
    for (let i = 1; i < back.length; i++) expect(back[i]!.t).toBeGreaterThanOrEqual(back[i - 1]!.t)
  })

  it('does not touch the file synchronously per frame', async () => {
    vi.mocked(appendFileSync).mockClear()
    const rec = createRecorder(file)
    for (let i = 0; i < 20; i++) rec.write(frames[i % frames.length]!)
    expect(appendFileSync).not.toHaveBeenCalled()
    await rec.close()
  })

  it('drops the aUEC balance before writing and keeps everything else, unknown fields included (T7)', async () => {
    const withWallet = { ...FLYING, actor: { state: { locomotion: 'ACTOR_LOCOMOTION_STATE_SEATED', uec_balance: 1284500 }, vitals: { heart_rate: 72 } } }
    const changed = withUnknownField(encodeFrame(withWallet), ['vehicle', 'state', 'flight', 'instruments'], 42)
    const rec = createRecorder(file)
    rec.write(encodeFrame(withWallet))
    rec.write(changed)
    await rec.close()
    const back = readRecording(file)
    expect(back).toHaveLength(2)
    const { uec_balance: _wallet, ...state } = withWallet.actor.state
    expect(decoded(back[0]!.b)).toEqual(decoded(encodeFrame({ ...withWallet, actor: { ...withWallet.actor, state } })))
    expect(decoded(back[0]!.b)).toMatchObject({ actor: { state: { locomotion: 'ACTOR_LOCOMOTION_STATE_SEATED' }, vitals: { heart_rate: 72 } } })
    expect((decoded(back[0]!.b).actor as { state: object }).state).not.toHaveProperty('uec_balance')
    expect(decoded(back[1]!.b)).toEqual(decoded(back[0]!.b))
    // the recording still shows the schema change the game sent
    expect(unknownMessages(back[1]!.b, messageType('TelemetryStreamResponse'))).toEqual(['VehicleFlightInstruments'])
  })

  it('writes nothing for bytes that do not decode as a frame (T7)', async () => {
    const rec = createRecorder(file)
    rec.write(frames[0]!)
    rec.write(new Uint8Array([0xff, 0xff, 0xff, 0xff]))
    rec.write(frames[1]!)
    await rec.close()
    expect(readRecording(file).map((f) => [...f.b])).toEqual([[...frames[0]!], [...frames[1]!]])
  })

  it('writes after close are dropped', async () => {
    const rec = createRecorder(file)
    rec.write(frames[0]!)
    await rec.close()
    rec.write(frames[1]!)
    expect(readRecording(file)).toHaveLength(1)
  })

  it('a write error stops the recording and never throws', async () => {
    const broken = createRecorder(join(dir, 'missing', 'rec.jsonl'))
    expect(() => {
      broken.write(frames[0]!)
      broken.write(frames[1]!)
      broken.write(frames[2]!)
    }).not.toThrow()
    await expect(broken.close()).resolves.toBeUndefined()
  })
})
