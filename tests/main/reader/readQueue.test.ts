import { describe, expect, it } from 'vitest'
import { createReadQueue } from '../../../src/main/reader/readQueue'
import type { ReadOutcome } from '../../../src/main/server'
import { READ_FAILED } from '../../../src/shared/protocol'
import { MAX_QUEUED_CAPTURES, READ_QUEUE_FULL, type ReadQueueStatus } from '../../../src/shared/protocol'

interface Deferred<T> { promise: Promise<T>; resolve(v: T): void; reject(e: unknown): void }
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const tick = async (): Promise<void> => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const outcome = (tag: string): ReadOutcome => ({ result: { tag } as never })

function setup(max?: number, hooks: { onTaken?: () => void; onChange?: () => void; failed?: () => void } = {}) {
  const captures: Deferred<{ shot: string } | { error: string }>[] = []
  const reads: { shot: string; d: Deferred<ReadOutcome> }[] = []
  const log: string[] = []
  const statuses: ReadQueueStatus[] = []
  let clock = Date.parse('2026-12-06T10:00:00Z')
  const q = createReadQueue<string>({
    capture: () => { const d = deferred<{ shot: string } | { error: string }>(); captures.push(d); log.push('capture'); return d.promise },
    read: (shot) => { const d = deferred<ReadOutcome>(); reads.push({ shot, d }); log.push(`read:${shot}`); return d.promise },
    failed: (error) => { hooks.failed?.(); return { result: { failed: error } as never, error } },
    onTaken: () => { log.push('taken'); hooks.onTaken?.() },
    onChange: (s) => { statuses.push({ ...s }); hooks.onChange?.() },
    now: () => (clock += 1000),
    max,
  })
  return { q, captures, reads, log, statuses }
}

describe('readQueue', () => {
  it('five requests during a running read: five captures, five onTaken, reads run one at a time in request order', async () => {
    const t = setup()
    const first = t.q.request()
    await tick()
    t.captures[0].resolve({ shot: 's0' })
    await tick()
    expect(t.reads.map((r) => r.shot)).toEqual(['s0']) // a Claude read is now running
    const rest = [1, 2, 3, 4].map(() => t.q.request())
    for (let i = 1; i <= 4; i++) {
      await tick()
      t.captures[i].resolve({ shot: `s${i}` })
    }
    await tick()
    expect(t.log.filter((l) => l === 'capture')).toHaveLength(5)
    expect(t.log.filter((l) => l === 'taken')).toHaveLength(5)
    expect(t.reads).toHaveLength(1) // still one at a time
    expect(t.q.status.waiting).toBe(4)
    const results: string[] = []
    const all = [first, ...rest].map((p) => p.then((o) => results.push((o.result as never as { tag: string }).tag)))
    for (let i = 0; i < 5; i++) {
      await tick()
      expect(t.reads).toHaveLength(i + 1)
      t.reads[i].d.resolve(outcome(`r${i}`))
    }
    await Promise.all(all)
    expect(t.reads.map((r) => r.shot)).toEqual(['s0', 's1', 's2', 's3', 's4'])
    expect(results).toEqual(['r0', 'r1', 'r2', 'r3', 'r4'])
  })

  it('the eleventh request while ten wait is refused with READ_QUEUE_FULL, no capture, no onTaken, fullAt set', async () => {
    const t = setup()
    const pending = Array.from({ length: MAX_QUEUED_CAPTURES }, () => t.q.request())
    await tick()
    const capturesBefore = t.captures.length
    const refused = await t.q.request()
    expect(refused.error).toBe(READ_QUEUE_FULL)
    expect(refused.result).toEqual({ failed: READ_QUEUE_FULL })
    expect(t.captures).toHaveLength(capturesBefore)
    expect(t.log.filter((l) => l === 'taken')).toHaveLength(0)
    expect(t.q.status.fullAt).not.toBeNull()
    void pending
  })

  it('captures are serialized: a second capture starts only after the first returned', async () => {
    const t = setup()
    void t.q.request()
    void t.q.request()
    await tick()
    expect(t.captures).toHaveLength(1)
    t.captures[0].resolve({ shot: 'a' })
    await tick()
    expect(t.captures).toHaveLength(2)
  })

  it('a capture error resolves at once with that error and never reaches read; failed is set', async () => {
    const t = setup()
    const p = t.q.request()
    await tick()
    t.captures[0].resolve({ error: 'STAR CITIZEN WINDOW NOT FOUND' })
    const o = await p
    expect(o.error).toBe('STAR CITIZEN WINDOW NOT FOUND')
    expect(t.reads).toHaveLength(0)
    expect(t.log).not.toContain('taken')
    expect(t.q.status.failed?.error).toBe('STAR CITIZEN WINDOW NOT FOUND')
    expect(t.q.status.failed?.at).toMatch(/^2026-12-06T/)
  })

  it('a capture that throws resolves failed(READ_FAILED)', async () => {
    const t = setup()
    const p = t.q.request()
    await tick()
    t.captures[0].reject(new Error('boom'))
    expect((await p).error).toBe(READ_FAILED)
  })

  it('a read that throws resolves READ FAILED and the next read runs', async () => {
    const t = setup()
    const p1 = t.q.request()
    const p2 = t.q.request()
    await tick()
    t.captures[0].resolve({ shot: 'a' })
    await tick()
    t.captures[1].resolve({ shot: 'b' })
    await tick()
    t.reads[0].d.reject(new Error('boom'))
    const o1 = await p1
    expect(o1.error).toBe(READ_FAILED)
    await tick()
    expect(t.reads.map((r) => r.shot)).toEqual(['a', 'b'])
    t.reads[1].d.resolve(outcome('ok'))
    expect((await p2).error).toBeUndefined()
  })

  it('status goes reading:false waiting:0 when the last read ends; onChange after every transition', async () => {
    const t = setup()
    const p = t.q.request()
    await tick()
    t.captures[0].resolve({ shot: 'a' })
    await tick()
    expect(t.q.status).toMatchObject({ reading: true, waiting: 0 })
    expect(t.q.status.capturedAt).toMatch(/^2026-12-06T/)
    t.reads[0].d.resolve(outcome('ok'))
    await p
    await tick()
    expect(t.q.status).toMatchObject({ reading: false, waiting: 0 })
    const last = t.statuses[t.statuses.length - 1]
    expect(last).toMatchObject({ reading: false, waiting: 0 })
    expect(t.statuses.some((s) => s.reading)).toBe(true)
    expect(t.statuses.length).toBeGreaterThanOrEqual(3)
  })

  it('onTaken throws: the request still resolves and the next capture runs', async () => {
    let boom = true
    const t = setup(undefined, { onTaken: () => { if (boom) { boom = false; throw new Error('shutter') } } })
    const p1 = t.q.request()
    const p2 = t.q.request()
    await tick()
    t.captures[0].resolve({ shot: 'a' })
    await tick()
    t.captures[1].resolve({ shot: 'b' })
    await tick()
    t.reads[0].d.resolve(outcome('r0'))
    await tick()
    t.reads[1].d.resolve(outcome('r1'))
    expect((await p1).error).toBeUndefined()
    expect((await p2).error).toBeUndefined()
    expect(t.q.status).toMatchObject({ reading: false, waiting: 0 })
  })

  it('onChange throws: reads continue and status ends idle', async () => {
    const t = setup(undefined, { onChange: () => { throw new Error('broadcast') } })
    const p1 = t.q.request()
    const p2 = t.q.request()
    await tick()
    t.captures[0].resolve({ shot: 'a' })
    await tick()
    t.captures[1].resolve({ shot: 'b' })
    await tick()
    t.reads[0].d.resolve(outcome('r0'))
    await tick()
    t.reads[1].d.resolve(outcome('r1'))
    await Promise.all([p1, p2])
    await tick()
    expect(t.q.status).toMatchObject({ reading: false, waiting: 0 })
    const p3 = t.q.request()
    await tick()
    t.captures[2].resolve({ shot: 'c' })
    await tick()
    t.reads[2].d.resolve(outcome('r2'))
    expect((await p3).error).toBeUndefined()
  })

  it('failed throws on a capture error: the request still resolves and the queue keeps working', async () => {
    let boom = true
    const t = setup(undefined, { failed: () => { if (boom) { boom = false; throw new Error('failed()') } } })
    const p1 = t.q.request()
    await tick()
    t.captures[0].resolve({ error: 'STAR CITIZEN WINDOW NOT FOUND' })
    expect((await p1).error).toBe('STAR CITIZEN WINDOW NOT FOUND')
    const p2 = t.q.request()
    await tick()
    t.captures[1].resolve({ shot: 'b' })
    await tick()
    t.reads[0].d.resolve(outcome('ok'))
    expect((await p2).error).toBeUndefined()
  })
})
