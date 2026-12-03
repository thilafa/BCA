import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StopWork, WorkBox } from '@core/hold/stopWork'
import { createViewStore } from '../../src/main/viewStore'

const INITIAL = { camera: null, held: null, arrivedSince: false }

let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-view-'))
  file = join(dir, 'view.json')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const box = (id: string): WorkBox => ({ id, size: 16, objectiveId: 'M:0', contractId: 'M', destId: 'seraphim', commodity: 'Gold', placement: null, offGrid: false })
/** a stop at `locationId` loading two boxes */
const work = (locationId: string): StopWork => ({ locationId, unload: [], load: [box('M:0~p0#0'), box('M:0~p0#1')] })

function open() {
  const onChange = vi.fn()
  const onError = vi.fn()
  return { store: createViewStore({ file, onChange, onError }), onChange, onError }
}

/** a store holding the stop at `locationId` (the automatic tracking moved all of its work) */
function holding(locationId: string) {
  const v = open()
  v.store.afterAuto(work(locationId), null, '2026-12-03T10:00:00.000Z')
  expect(v.store.state.held?.locationId).toBe(locationId)
  v.onChange.mockClear()
  return v
}

describe('view store', () => {
  it('starts empty without a file, and reports nothing', () => {
    const { store, onError } = open()
    expect(store.state).toEqual(INITIAL)
    expect(onError).not.toHaveBeenCalled()
  })

  it('starts empty and survives a corrupt file', () => {
    writeFileSync(file, '{nope')
    let opened: ReturnType<typeof open> | undefined
    expect(() => (opened = open())).not.toThrow()
    expect(opened!.store.state).toEqual(INITIAL)
    expect(opened!.onError).toHaveBeenCalledTimes(1)
  })

  it('starts empty from a file with malformed content, and reports it', () => {
    writeFileSync(file, JSON.stringify({ version: 1, camera: [0, 0, 1], held: { locationId: 3 }, arrivedSince: true }))
    const { store, onError } = open()
    expect(store.state).toEqual(INITIAL)
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('saves and reloads', () => {
    const { store, onChange } = open()
    expect(store.setCamera([0, 0, 2])).toBe(true)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, camera: [0, 0, 1], held: null, arrivedSince: false })
    const again = open()
    expect(again.store.state.camera).toEqual([0, 0, 1])
    expect(again.onError).not.toHaveBeenCalled()
  })

  it('reloads a held stop and arrivedSince', () => {
    const { store } = holding('everus')
    store.arrived({ kind: 'quantum' })
    store.afterAuto(work('ruin'), null, '2026-12-03T11:00:00.000Z')
    const again = open().store.state
    expect(again).toEqual(store.state)
    expect(again.held?.locationId).toBe('ruin')
    expect(again.arrivedSince).toBe(true)
  })

  it('refuses a bad camera without saving', () => {
    const { store, onChange } = open()
    expect(store.setCamera([0, 0, 0])).toBe(false)
    expect(store.setCamera('up')).toBe(false)
    expect(onChange).not.toHaveBeenCalled()
    expect(existsSync(file)).toBe(false)
    expect(store.state.camera).toBeNull()
  })

  it('does not save the same camera twice', () => {
    const { store, onChange } = open()
    expect(store.setCamera([0, 0, 1])).toBe(true)
    expect(store.setCamera([0, 0, 3])).toBe(true)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('an automatic change that moves work holds the stop; one that moves none keeps the state', () => {
    const { store, onChange } = open()
    store.afterAuto(work('everus'), work('everus'), 't0')
    expect(store.state.held).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
    store.afterAuto(work('everus'), null, 't1')
    expect(store.state.held).toEqual({ locationId: 'everus', at: 't1', work: work('everus') })
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('quantum arrival releases and sets arrivedSince', () => {
    const { store, onChange } = open()
    store.afterAuto(work('everus'), null, 't')
    expect(store.state.held).not.toBeNull()
    store.arrived({ kind: 'quantum' })
    expect(store.state.held).toBeNull()
    expect(store.state.arrivedSince).toBe(true)
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('an inventory elsewhere releases, the same place does not', () => {
    const { store } = holding('everus')
    store.arrived({ kind: 'quantum' })
    store.afterAuto(work('everus'), null, 't')
    expect(store.state.held?.locationId).toBe('everus')
    expect(store.state.arrivedSince).toBe(true)

    store.arrived({ kind: 'location', locationId: 'everus', inventory: true })
    expect(store.state.held?.locationId).toBe('everus')
    expect(store.state.arrivedSince).toBe(false)

    store.arrived({ kind: 'quantum' })
    store.afterAuto(work('everus'), null, 't')
    store.arrived({ kind: 'location', locationId: 'ruin', inventory: false })
    expect(store.state.held?.locationId).toBe('everus')
    expect(store.state.arrivedSince).toBe(false)

    store.arrived({ kind: 'location', locationId: 'ruin', inventory: true })
    expect(store.state.held).toBeNull()
    expect(store.state.arrivedSince).toBe(false)
  })

  it('a manual cargo batch releases; an edit does not', () => {
    const { store } = holding('everus')
    store.afterManual([{ type: 'field.edit' }])
    expect(store.state.held?.locationId).toBe('everus')
    store.afterManual([{ type: 'cargo.pickedUp' }])
    expect(store.state.held).toBeNull()
  })

  it('a manual location change clears arrivedSince, other commands keep it', () => {
    const { store } = open()
    store.arrived({ kind: 'quantum' })
    store.afterManual([{ type: 'field.edit' }])
    expect(store.state.arrivedSince).toBe(true)
    store.afterManual([{ type: 'location.setCurrent' }])
    expect(store.state.arrivedSince).toBe(false)
  })

  it('undo after automatic batches restores the hold before each one, step by step', () => {
    const { store, onChange } = open()
    store.afterAuto(work('everus'), null, 't1')
    const first = store.state.held
    expect(first?.locationId).toBe('everus')
    store.afterAuto(work('ruin'), null, 't2')
    expect(store.state.held?.locationId).toBe('ruin')
    onChange.mockClear()

    store.afterUndo()
    expect(store.state.held).toBe(first)
    store.afterUndo()
    expect(store.state.held).toBeNull()
    expect(onChange).toHaveBeenCalledTimes(2)
    // saved as it is now
    expect(JSON.parse(readFileSync(file, 'utf8')).held).toBeNull()
    // nothing left to restore
    store.afterUndo()
    expect(store.state.held).toBeNull()
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('undo of an automatic batch that moved nothing keeps the hold of the batch before it', () => {
    // A holds everus; B moves none of the next stop's work
    const { store } = holding('everus')
    const held = store.state.held
    store.afterAuto(work('everus'), work('everus'), 't1')
    expect(store.state.held).toBe(held)
    // UNDO reverts B: A is still applied, so the hold stays
    store.afterUndo()
    expect(store.state.held).toBe(held)
    // UNDO reverts A: nothing held
    store.afterUndo()
    expect(store.state.held).toBeNull()
  })

  it('an automatic batch whose view update throws still counts for undo', () => {
    let fail = true
    const onChange = vi.fn(() => {
      if (fail) throw new Error('broadcast broke')
    })
    const store = createViewStore({ file, onChange, onError: vi.fn() })
    expect(() => store.afterAuto(work('everus'), null, 't1')).toThrow('broadcast broke')
    expect(store.state.held?.locationId).toBe('everus')
    fail = false
    store.afterUndo()
    expect(store.state.held).toBeNull()
  })

  it('a manual batch after an automatic one makes undo a no-op for the hold', () => {
    const { store, onChange } = open()
    store.afterAuto(work('everus'), null, 't1')
    const held = store.state.held
    store.afterManual([{ type: 'field.edit' }])
    expect(store.state.held).toBe(held)
    onChange.mockClear()
    store.afterUndo()
    expect(store.state.held).toBe(held)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('the undo stack is not saved: a reopened store has nothing to restore', () => {
    const { store } = open()
    store.afterAuto(work('everus'), null, 't1')
    const again = open().store
    expect(again.state.held?.locationId).toBe('everus')
    again.afterUndo()
    expect(again.state.held?.locationId).toBe('everus')
  })

  it('release clears the hold', () => {
    const { store, onChange } = holding('everus')
    store.release()
    expect(store.state.held).toBeNull()
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('does not call onChange when nothing changed', () => {
    const { store, onChange } = open()
    store.release()
    store.afterManual([{ type: 'cargo.pickedUp' }])
    store.arrived({ kind: 'location', locationId: 'ruin', inventory: true })
    expect(onChange).not.toHaveBeenCalled()
    expect(existsSync(file)).toBe(false)
  })

  it('a save that fails is reported, never thrown, and the change still holds', () => {
    const { store, onChange, onError } = open()
    // a folder where the file should be: the write cannot replace it
    mkdirSync(file)
    expect(() => store.setCamera([1, 0, 0])).not.toThrow()
    expect(store.state.camera).toEqual([1, 0, 0])
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})
