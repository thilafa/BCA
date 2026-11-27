import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import type { Command } from '@core/model/commands'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { openPersistentStore, type StateHealth } from '../../src/main/stateStore'

const ref = loadReferenceData(resolve(__dirname, '../../data/reference'))
const ship: Command = { type: 'ship.select', origin: 'user', name: ref.ships[0]!.name }

let dir = ''
let file = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-statestore-'))
  file = join(dir, 'state.json')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const open = (onHealth?: (h: StateHealth) => void) => openPersistentStore({ file, ref, costs: DEFAULT_COSTS, debounceMs: 10_000, onHealth })

describe('openPersistentStore', () => {
  it('starts fresh without a file and saves changes', async () => {
    const p = open()
    expect(p.store.state).toEqual(emptyState())
    expect(p.health).toEqual({ saveError: null, warning: null, historyError: null })
    p.store.dispatch(ship)
    await p.flush()
    expect(JSON.parse(readFileSync(file, 'utf8')).shipName).toBe(ref.ships[0]!.name)
    p.stop()
  })

  it('never saves over a state file it could not read', async () => {
    mkdirSync(file)
    const p = open()
    expect(p.store.state).toEqual(emptyState())
    expect(p.health.saveError).toMatch(/^STATE NOT SAVED: state.json could not be read/)
    p.store.dispatch(ship)
    await p.flush()
    expect(statSync(file).isDirectory()).toBe(true)
    p.stop()
  })

  it('never saves over a malformed state file that could not be moved aside', async () => {
    writeFileSync(file, '{not json')
    mkdirSync(join(file + '.bad', 'occupied'), { recursive: true }) // the rename onto .bad fails
    const p = open()
    expect(p.store.state).toEqual(emptyState())
    expect(p.health.saveError).toBe('STATE NOT SAVED: state.json is malformed and could not be moved aside; restart BCA once it can be moved aside')
    p.store.dispatch(ship)
    await p.flush()
    expect(readFileSync(file, 'utf8')).toBe('{not json')
    p.stop()
  })

  it('moves a state that cannot be planned aside and starts empty with a warning', () => {
    const broken = { ...emptyState(), contracts: { x: { id: 'x', status: 'active', acceptedAt: 'a', objectives: 5 } } }
    writeFileSync(file, JSON.stringify(broken))
    const p = open()
    expect(p.store.state).toEqual(emptyState())
    expect(p.health.warning).toMatch(/^STATE RESET: saved state could not be planned .*moved to state.json.bad$/)
    expect(JSON.parse(readFileSync(file + '.bad', 'utf8'))).toEqual(broken)
    expect(existsSync(file)).toBe(false)
    p.stop()
  })

  it('never saves over a state that cannot be planned when it could not be moved aside', async () => {
    const broken = JSON.stringify({ ...emptyState(), contracts: { x: { id: 'x', status: 'active', acceptedAt: 'a', objectives: 5 } } })
    writeFileSync(file, broken)
    mkdirSync(join(file + '.bad', 'occupied'), { recursive: true }) // the rename onto .bad fails
    const p = open()
    expect(p.store.state).toEqual(emptyState())
    expect(p.health.warning).toMatch(/^STATE RESET: saved state could not be planned .*could not be moved aside$/)
    expect(p.health.saveError).toMatch(/^STATE NOT SAVED: /)
    p.store.dispatch(ship)
    await p.flush()
    expect(readFileSync(file, 'utf8')).toBe(broken)
    p.stop()
  })

  it('reports a failed save until a later save succeeds', async () => {
    const onHealth = vi.fn()
    const p = open(onHealth)
    mkdirSync(file + '.tmp') // the atomic write's temp file cannot be created
    p.store.dispatch(ship)
    await expect(p.flush()).rejects.toThrow()
    expect(p.health.saveError).toMatch(/^STATE NOT SAVED: /)
    expect(onHealth).toHaveBeenLastCalledWith(p.health)
    rmSync(file + '.tmp', { recursive: true })
    await p.flush()
    expect(p.health.saveError).toBeNull()
    expect(onHealth).toHaveBeenCalledTimes(2)
    p.stop()
  })
})
