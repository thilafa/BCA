import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRecorder, readRecording } from '../../src/main/telemetry/recorder'
import { readReplay } from '../../scripts/fake-game-server.mjs'
import { encodeFrame, FLYING, FLYING_50 } from '../builders/telemetry'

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

const frames = [encodeFrame(FLYING), encodeFrame(FLYING_50), new Uint8Array([1, 2, 3])]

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
    const many = Array.from({ length: 50 }, (_, i) => new Uint8Array([i, 7, i ^ 0x55]))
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
