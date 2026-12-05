import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRecorder, readRecording } from '../../src/main/telemetry/recorder'
import { readReplay } from '../../scripts/fake-game-server.mjs'
import { encodeFrame, FLYING, FLYING_50 } from '../builders/telemetry'

let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-recorder-'))
  file = join(dir, 'rec.jsonl')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const frames = [encodeFrame(FLYING), encodeFrame(FLYING_50), new Uint8Array([1, 2, 3])]

describe('telemetry recorder', () => {
  it('writes and reads back frames in order with their offsets', () => {
    const rec = createRecorder(file)
    for (const f of frames) rec.write(f)
    rec.close()
    const back = readRecording(file)
    expect(back.map((f) => [...f.b])).toEqual(frames.map((f) => [...f]))
    expect(back[0]!.t).toBe(0)
    for (let i = 1; i < back.length; i++) expect(back[i]!.t).toBeGreaterThanOrEqual(back[i - 1]!.t)
  })

  it('skips a broken line', () => {
    const rec = createRecorder(file)
    rec.write(frames[0]!)
    appendFileSync(file, 'not json\n{"t":"x","b":1}\n')
    rec.write(frames[1]!)
    rec.close()
    expect(readRecording(file).map((f) => [...f.b])).toEqual([[...frames[0]!], [...frames[1]!]])
  })

  it('writes the lines the fake game server replays', () => {
    const rec = createRecorder(file)
    for (const f of frames) rec.write(f)
    rec.close()
    const replay = readReplay(readFileSync(file, 'utf8'))
    expect(replay.map((f) => [...f.bytes])).toEqual(frames.map((f) => [...f]))
    expect(replay.map((f) => f.at)).toEqual(readRecording(file).map((f) => f.t))
  })

  it('stops writing after close, and a write error does not throw', () => {
    const rec = createRecorder(file)
    rec.write(frames[0]!)
    rec.close()
    rec.write(frames[1]!)
    expect(readRecording(file)).toHaveLength(1)
    const broken = createRecorder(join(dir, 'missing', 'rec.jsonl'))
    expect(() => broken.write(frames[0]!)).not.toThrow()
    expect(() => broken.close()).not.toThrow()
  })
})
