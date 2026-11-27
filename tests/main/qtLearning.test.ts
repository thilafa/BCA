// Polish 3 QT: the owner's quantum jumps learned from Game.log into userData, per ship, with sample counts.
// Synthetic lines and made-up ids only.
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { Store } from '@core/model/store'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { startLogPipeline, type LogPipeline } from '../../src/main/logPipeline'
import { LogWatcher } from '../../src/main/logWatcher'
import { createQtLearner, createQtStore, QT_KEEP, seedQtFromBackups } from '../../src/main/qtLearning'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))

const at = (s: number): string => new Date(Date.parse('2026-11-27T01:00:00.000Z') + s * 1000).toISOString()
const NAV = (vehicle: string): string => `[ItemNavigation][CL][1234] | NOT AUTH | ${vehicle}_1000000001[2000000001]|`
const route = (s: number, start: string, vehicle = 'DRAK_Ironclad'): string =>
  `<${at(s)}> [Notice] <Calculate Route> ${NAV(vehicle)}CSCItemNavigation::CalculateRoute|Projected Start Location is ${start} for route to destination rs_ext_test_l1 [Team_CGP4][QuantumTravel]`
const arrived = (s: number, vehicle = 'DRAK_Ironclad'): string =>
  `<${at(s)}> [Notice] <Quantum Drive Arrived - Arrived at Final Destination> ${NAV(vehicle)}CSCItemNavigation::OnQuantumDriveArrived|Quantum Drive has arrived at final destination [Team_CGP4][QuantumTravel]`
/** a jump from `from` that arrives `seconds` later, the next route naming `to` */
const jump = (t0: number, from: string, to: string, seconds: number, vehicle = 'DRAK_Ironclad'): string[] => [route(t0, from, vehicle), arrived(t0 + seconds, vehicle), route(t0 + seconds + 60, to, vehicle)]

const DEFAULTS = ref.qtDefaults!

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-qt-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('qt-defaults.json', () => {
  it('ships one global default (estimates) with a source', () => {
    const raw = JSON.parse(readFileSync(resolve(__dirname, '../../data/reference/qt-defaults.json'), 'utf8')) as Record<string, unknown>
    expect(typeof raw['source']).toBe('string')
    expect(DEFAULTS.overheadS).toBeGreaterThan(0)
    expect(DEFAULTS.sPerGm).toBeGreaterThan(0)
    expect(DEFAULTS.gatewayS).toBe(120)
  })
})

describe('createQtStore', () => {
  it('keeps samples per ship, ignores a sample it already has (a re-read log), and persists them', () => {
    const file = join(dir, 'qt-learned.json')
    const store = createQtStore({ file })
    expect(store.add('Drake Ironclad', { at: at(1), gm: 50, s: 250 })).toBe(true)
    expect(store.add('Drake Ironclad', { at: at(1), gm: 50, s: 250 })).toBe(false)
    store.add('Drake Ironclad', { at: at(2), gm: 20, s: 160 })
    store.save()
    const again = createQtStore({ file })
    expect(again.view(DEFAULTS).ships['Drake Ironclad']).toMatchObject({ samples: 2 })
  })

  it('fits each ship (the sample count with it) and keeps only the latest QT_KEEP samples', () => {
    const store = createQtStore({ file: join(dir, 'qt.json') })
    for (let k = 0; k < QT_KEEP + 10; k++) store.add('RSI Hermes', { at: at(k), gm: 10 + (k % 50), s: 100 + 4 * (10 + (k % 50)) })
    const fit = store.view(DEFAULTS).ships['RSI Hermes']!
    expect(fit.samples).toBe(QT_KEEP)
    expect(fit.overheadS).toBeCloseTo(100, 6)
    expect(fit.sPerGm).toBeCloseTo(4, 6)
  })

  it('an unreadable file starts empty', () => {
    const file = join(dir, 'bad.json')
    writeFileSync(file, '{not json')
    expect(createQtStore({ file }).view(DEFAULTS)).toEqual({ defaults: DEFAULTS, ships: {} })
  })
})

describe('createQtLearner', () => {
  it('learns a jump between two known places of one system, keyed by the BCA ship, distance from the reference data', () => {
    const store = createQtStore({ file: join(dir, 'qt.json') })
    const onChange = vi.fn()
    const learner = createQtLearner({ ref, store, onChange })
    learner.feed(jump(0, 'Ruin Station', 'Checkmate Station', 300))
    const ruin = ref.locations.find((l) => l.name === 'Ruin Station')!.pos!
    const mate = ref.locations.find((l) => l.name === 'Checkmate Station')!.pos!
    const gm = Math.hypot(ruin.x - mate.x, ruin.y - mate.y, ruin.z - mate.z) / 1e9
    expect(store.samples('Drake Ironclad')).toEqual([{ at: at(300), gm, s: 300 }])
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('skips a jump with an end it cannot place (a system or planet name), the same place twice, another system, or an implausible time', () => {
    const store = createQtStore({ file: join(dir, 'qt.json') })
    const learner = createQtLearner({ ref, store, onChange: () => {} })
    learner.feed([
      ...jump(0, 'Pyro', 'Checkmate Station', 300),
      ...jump(1000, 'Ruin Station', 'Ruin Station', 300),
      ...jump(2000, 'Ruin Station', 'Lorville', 300),
      ...jump(3000, 'Ruin Station', 'Checkmate Station', 5),
      ...jump(4000, 'Ruin Station', 'Checkmate Station', 3600)
    ])
    expect(store.samples('Drake Ironclad')).toEqual([])
  })

  it('a vehicle that is no BCA ship is kept under its class', () => {
    const store = createQtStore({ file: join(dir, 'qt.json') })
    createQtLearner({ ref, store, onChange: () => {} }).feed(jump(0, 'Ruin Station', 'Checkmate Station', 300, 'XXXX_Testship'))
    expect(store.samples('XXXX_Testship')).toHaveLength(1)
  })
})

describe('seedQtFromBackups: a one-time seed from the Game.log backups (fix round 1)', () => {
  const DAY = 86_400_000
  const NOW = Date.parse('2026-11-27T12:00:00.000Z')
  /** a synthetic backup file holding `lines`, last written `daysAgo` days before NOW */
  const backup = (backups: string, name: string, lines: string[], daysAgo: number): void => {
    const file = join(backups, name)
    writeFileSync(file, lines.join('\n') + '\n')
    const t = new Date(NOW - daysAgo * DAY)
    utimesSync(file, t, t)
  }
  const setupBackups = (): string => {
    const backups = join(dir, 'logbackups')
    mkdirSync(backups)
    backup(backups, 'Game Build(1) 01.log', jump(0, 'Ruin Station', 'Checkmate Station', 300), 3)
    // its own tracker: a route left pending at the end of one file never pairs with the next file's arrival
    backup(backups, 'Game Build(1) 02.log', [route(5000, 'Ruin Station')], 2)
    backup(backups, 'Game Build(1) 03.log', [arrived(5040), route(5100, 'Checkmate Station')], 1)
    // older than 90 days: an older patch's QT speeds stay out
    backup(backups, 'Game Build(1) 00.log', jump(9000, 'Ruin Station', 'Checkmate Station', 200), 120)
    writeFileSync(join(backups, 'notes.txt'), 'not a log')
    return backups
  }

  it('learns the jumps of the backups from the last 90 days, each file on its own, and records that it ran', async () => {
    const file = join(dir, 'qt.json')
    const store = createQtStore({ file })
    const onChange = vi.fn()
    const result = await seedQtFromBackups({ dir: setupBackups(), ref, store, now: NOW, onChange })
    expect(result).toEqual({ files: 3, learned: 1 })
    expect(store.samples('Drake Ironclad').map((s) => s.s)).toEqual([300])
    expect(store.seeded()).toBe(true)
    expect(onChange).toHaveBeenCalledTimes(1)
    // recorded in userData: a restart does not seed again
    expect(createQtStore({ file }).seeded()).toBe(true)
  })

  it('runs once per install: a second call reads nothing', async () => {
    const store = createQtStore({ file: join(dir, 'qt.json') })
    const backups = setupBackups()
    await seedQtFromBackups({ dir: backups, ref, store, now: NOW, onChange: () => {} })
    backup(backups, 'Game Build(1) 04.log', jump(20000, 'Checkmate Station', 'Ruin Station', 280), 0)
    expect(await seedQtFromBackups({ dir: backups, ref, store, now: NOW, onChange: () => {} })).toBeNull()
    expect(store.samples('Drake Ironclad')).toHaveLength(1)
  })

  it('without a backups folder it does nothing and tries again next time', async () => {
    const store = createQtStore({ file: join(dir, 'qt.json') })
    expect(await seedQtFromBackups({ dir: join(dir, 'missing'), ref, store, now: NOW, onChange: () => {} })).toBeNull()
    expect(store.seeded()).toBe(false)
  })

  it('never blocks: it returns at once and learns in the background', () => {
    const store = createQtStore({ file: join(dir, 'qt.json') })
    const pending = seedQtFromBackups({ dir: setupBackups(), ref, store, now: NOW, onChange: () => {} })
    expect(pending).toBeInstanceOf(Promise)
    expect(store.samples('Drake Ironclad')).toEqual([])
    return pending
  })
})

describe('the log pipeline feeds the learner', () => {
  let pipeline: LogPipeline | null = null
  afterEach(() => pipeline?.stop())

  it('on the startup pass, again on a resync (a fresh tracker), and on live lines', async () => {
    const file = join(dir, 'Game.log')
    writeFileSync(file, jump(0, 'Ruin Station', 'Checkmate Station', 300).join('\n') + '\n')
    const qt = { reset: vi.fn(), feed: vi.fn() }
    const store = new Store(emptyState(), ref, DEFAULT_COSTS)
    pipeline = startLogPipeline({ store, path: file, createWatcher: (p) => new LogWatcher(p, 20), qt })
    expect(qt.reset).toHaveBeenCalledTimes(1)
    expect(qt.feed).toHaveBeenCalledWith(jump(0, 'Ruin Station', 'Checkmate Station', 300))
    appendFileSync(file, arrived(999) + '\n')
    const end = Date.now() + 2000
    while (!qt.feed.mock.calls.some((c) => (c[0] as string[])[0] === arrived(999))) {
      if (Date.now() > end) throw new Error('the live line never reached the learner')
      await new Promise((r) => setTimeout(r, 5))
    }
    pipeline.resync()
    expect(qt.reset).toHaveBeenCalledTimes(2)
  })
})
