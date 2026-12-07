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

describe('captureStore reports', () => {
  const REPORTED_AT = '2026-12-06T12:00:00.000Z'

  it('report writes <id>.report.json with the read\'s fields and marks it reported', async () => {
    const store = createCaptureStore({ dir, enabled: () => true })
    const read = { ...result('a1'), fields: { ...result('a1').fields, title: 'Haul', reward: 5000 } }
    await store.save(PNG, read)
    expect(store.reported()).toEqual([])
    expect(await store.report('a1', 'c1', REPORTED_AT)).toBe(true)
    expect(JSON.parse(readFileSync(join(dir, 'a1.report.json'), 'utf8'))).toEqual({ at: REPORTED_AT, contractId: 'c1', fields: read.fields })
    expect(store.reported()).toEqual(['a1'])
    // a second report of the same read changes nothing
    expect(await store.report('a1', 'c2', '2026-12-06T13:00:00.000Z')).toBe(true)
    expect(store.reported()).toEqual(['a1'])
    expect(JSON.parse(readFileSync(join(dir, 'a1.report.json'), 'utf8')).contractId).toBe('c1')
  })

  it('report of a capture never stored returns false and writes nothing', async () => {
    const store = createCaptureStore({ dir, enabled: () => true })
    expect(await store.report('nope', 'c1', REPORTED_AT)).toBe(false)
    expect(existsSync(dir)).toBe(false)
    await store.save(PNG, result('a1'))
    expect(await store.report('nope', 'c1', REPORTED_AT)).toBe(false)
    expect(await store.report('../a1', 'c1', REPORTED_AT)).toBe(false)
    expect(readdirSync(dir).sort()).toEqual(['a1.png', 'a1.read.json'])
    expect(store.reported()).toEqual([])
  })

  it('a reported capture is never pruned', async () => {
    const store = createCaptureStore({ dir, enabled: () => true, maxFiles: 5 })
    for (const id of ['old', 'mid']) await store.save(PNG, result(id))
    expect(await store.report('old', 'c1', REPORTED_AT)).toBe(true)
    const t = Date.now() / 1000
    for (const f of ['old.png', 'old.read.json', 'old.report.json']) utimesSync(join(dir, f), t - 300, t - 300)
    for (const f of ['mid.png', 'mid.read.json']) utimesSync(join(dir, f), t - 200, t - 200)

    await store.save(PNG, result('new')) // 7 files: the reported "old" stays, "mid" goes
    expect(readdirSync(dir).sort()).toEqual(['new.png', 'new.read.json', 'old.png', 'old.read.json', 'old.report.json'])
  })

  it('load finds reports written before', async () => {
    const before = createCaptureStore({ dir, enabled: () => true })
    for (const id of ['b', 'a']) await before.save(PNG, result(id))
    await before.report('b', 'c1', '2026-12-06T11:00:00.000Z')
    await before.report('a', 'c1', '2026-12-06T12:00:00.000Z')

    const after = createCaptureStore({ dir, enabled: () => true })
    expect(after.reported()).toEqual([])
    await after.load()
    expect(after.reported()).toEqual(['b', 'a'])
    // no folder yet: no reports, no error
    const empty = createCaptureStore({ dir: join(dir, '..', 'missing'), enabled: () => true })
    await empty.load()
    expect(empty.reported()).toEqual([])
  })

  it('file refuses ../ and dots', () => {
    const store = createCaptureStore({ dir, enabled: () => true })
    expect(store.file('a1')).toBe(join(dir, 'a1.png'))
    for (const id of ['../a1', '..', '.', 'a.b', 'a/b', 'a\\b', '%2e%2e', '']) expect(store.file(id)).toBeNull()
  })
})
