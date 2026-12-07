import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { startLogPipeline, type LogPipeline } from '../../src/main/logPipeline'
import { LogWatcher } from '../../src/main/logWatcher'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const POLL = 20
const BUILD = '<2026-12-04T19:02:12.251Z> ProductVersion: 4.10.201.48085'
const port = (n: number) => `<2026-12-04T19:02:13.000Z> [Notice] <GameTelemetry> Local services server is running on 127.0.0.1:${n}`

let dir: string
let file: string
let store: Store
let pipeline: LogPipeline | null

const fastWatcher = (path: string): LogWatcher => new LogWatcher(path, POLL)
async function until(cond: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition')
    await new Promise((r) => setTimeout(r, 5))
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-pipeline-tel-'))
  file = join(dir, 'Game.log')
  store = new Store(emptyState(), ref, DEFAULT_COSTS)
  pipeline = null
})
afterEach(() => {
  pipeline?.stop()
  rmSync(dir, { recursive: true, force: true })
})

describe('log pipeline telemetry info', () => {
  it('reports the build and the ports of the startup pass, then a live port', async () => {
    writeFileSync(file, [BUILD, port(2942), port(2950)].join('\n') + '\n')
    const calls: Array<{ port?: number; build?: string }> = []
    pipeline = startLogPipeline({ store, path: file, createWatcher: fastWatcher, onTelemetryInfo: (i) => calls.push(i) })
    expect(calls).toEqual([{ build: '4.10.201.48085' }, { port: 2942 }, { port: 2950 }])

    appendFileSync(file, port(2951) + '\n')
    await until(() => calls.length === 4)
    expect(calls[3]).toEqual({ port: 2951 })
  })

  it('keeps the log flowing when the listener throws', async () => {
    writeFileSync(file, '')
    const errors: unknown[] = []
    const calls: number[] = []
    pipeline = startLogPipeline({
      store,
      path: file,
      createWatcher: fastWatcher,
      onTelemetryInfo: (i) => {
        if (i.port !== undefined) calls.push(i.port)
        throw new Error('listener down')
      },
      onSignalError: (e) => errors.push(e)
    })
    appendFileSync(file, port(2942) + '\n' + port(2943) + '\n')
    await until(() => calls.length === 2)
    expect(calls).toEqual([2942, 2943])
    expect(errors).toHaveLength(2)
  })
})
