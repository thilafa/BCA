import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ReadResult } from '@core/reader/types'
import { createCaptureStore } from '../../../src/main/reader/captureStore'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
const result = (id: string): ReadResult => ({
  id,
  at: '2026-11-26T10:00:00.000Z',
  engine: 'paddle',
  model: null,
  ms: 12,
  fields: { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] },
  matchedContractId: null
})

let dir: string
beforeEach(() => (dir = join(mkdtempSync(join(tmpdir(), 'bca-captures-')), 'captures')))
afterEach(() => rmSync(join(dir, '..'), { recursive: true, force: true }))

describe('captureStore', () => {
  it('saves the PNG and the read result under the read id', async () => {
    const store = createCaptureStore({ dir, enabled: () => true })
    await store.save(PNG, result('a1'))
    expect(readdirSync(dir).sort()).toEqual(['a1.png', 'a1.read.json'])
    expect(new Uint8Array(readFileSync(join(dir, 'a1.png')))).toEqual(PNG)
    expect(JSON.parse(readFileSync(join(dir, 'a1.read.json'), 'utf8'))).toEqual(result('a1'))
  })

  it('writes nothing while storing captures is off', async () => {
    const store = createCaptureStore({ dir, enabled: () => false })
    await store.save(PNG, result('a1'))
    expect(existsSync(dir)).toBe(false)
  })

  it('prunes the oldest captures, with all their files, to stay within the file limit', async () => {
    const store = createCaptureStore({ dir, enabled: () => true, maxFiles: 4 })
    for (const id of ['old', 'mid']) await store.save(PNG, result(id))
    // make the order unambiguous: "old" is the oldest, "mid" next
    const t = Date.now() / 1000
    for (const f of ['old.png', 'old.read.json']) utimesSync(join(dir, f), t - 300, t - 300)
    for (const f of ['mid.png', 'mid.read.json']) utimesSync(join(dir, f), t - 200, t - 200)

    await store.save(PNG, result('new')) // 6 files: "old" goes
    expect(readdirSync(dir).sort()).toEqual(['mid.png', 'mid.read.json', 'new.png', 'new.read.json'])
  })

  it('never prunes a capture the owner labelled, nor anything that is not a file', async () => {
    const store = createCaptureStore({ dir, enabled: () => true, maxFiles: 5 })
    for (const id of ['old', 'mid']) await store.save(PNG, result(id))
    writeFileSync(join(dir, 'old.label.json'), '{}') // added by the owner for evaluation
    mkdirSync(join(dir, 'notes.d'))
    const t = Date.now() / 1000
    for (const f of ['old.png', 'old.read.json', 'old.label.json', 'notes.d']) utimesSync(join(dir, f), t - 300, t - 300)
    for (const f of ['mid.png', 'mid.read.json']) utimesSync(join(dir, f), t - 200, t - 200)

    await store.save(PNG, result('new')) // 7 files: the labelled "old" stays, "mid" goes
    expect(readdirSync(dir).sort()).toEqual(['new.png', 'new.read.json', 'notes.d', 'old.label.json', 'old.png', 'old.read.json'])

    await store.save(PNG, result('newer')) // 7 files again: the oldest unlabelled capture, "new", goes
    expect(readdirSync(dir).sort()).toEqual(['newer.png', 'newer.read.json', 'notes.d', 'old.label.json', 'old.png', 'old.read.json'])
  })

  it('never writes outside its folder', async () => {
    const store = createCaptureStore({ dir, enabled: () => true })
    await expect(store.save(PNG, result('../escape'))).rejects.toThrow()
    expect(existsSync(join(dir, '..', 'escape.png'))).toBe(false)
  })
})
