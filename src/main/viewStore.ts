// The view every screen shares (camera direction, held stop, arrived-since), kept on the PC in userData/view.json so
// it survives a restart. Clients get it over the socket (server.ts, `view`).
import * as fs from 'node:fs'
import { holdAfterAuto, releasesHold, type HeldStop, type StopWork, type WorkBox } from '../core/hold/stopWork'
import type { Command } from '../core/model/commands'
import { normalizeDirection } from '../shared/camera'
import type { ArrivalSignal, ViewState } from '../shared/protocol'
import { isObject, writeFileAtomicSync } from './persistence'

export interface ViewStore {
  readonly state: ViewState
  /** turns the camera; false (nothing changes) when normalizeDirection refuses the direction */
  setCamera(direction: unknown): boolean
  /** BCA applied a change on its own (a clean freight read) that moved the next stop's work from `before` to `after` */
  afterAuto(before: StopWork | null, after: StopWork | null, at: string): void
  /**
   * the owner applied `commands`: a cargo command settles the held stop, a location change the arrival. Any manual
   * batch ends what afterUndo can restore (UNDO now reverts the owner's own batch)
   */
  afterManual(commands: readonly Pick<Command, 'type'>[]): void
  /** UNDO reverted a batch: the held stop as it was before the latest automatic batch (none since a manual one: nothing) */
  afterUndo(): void
  arrived(signal: ArrivalSignal): void
  /** the owner dismissed the held stop */
  release(): void
}

const initial = (): ViewState => ({ camera: null, held: null, arrivedSince: false })

const isWorkBox = (v: unknown): v is WorkBox =>
  isObject(v) &&
  typeof v['id'] === 'string' &&
  typeof v['size'] === 'number' &&
  typeof v['objectiveId'] === 'string' &&
  typeof v['contractId'] === 'string' &&
  (v['destId'] === null || typeof v['destId'] === 'string') &&
  typeof v['commodity'] === 'string' &&
  (v['placement'] === null || isObject(v['placement'])) &&
  typeof v['offGrid'] === 'boolean'

const isStopWork = (v: unknown): v is StopWork =>
  isObject(v) &&
  typeof v['locationId'] === 'string' &&
  Array.isArray(v['unload']) &&
  v['unload'].every((b: unknown) => isWorkBox(b) && typeof (b as { order?: unknown }).order === 'number') &&
  Array.isArray(v['load']) &&
  v['load'].every(isWorkBox)

const isHeldStop = (v: unknown): v is HeldStop => isObject(v) && typeof v['locationId'] === 'string' && typeof v['at'] === 'string' && isStopWork(v['work'])

/** The saved view; the initial one, with the reason, when the file cannot be read or holds anything malformed. */
function read(file: string): { state: ViewState; error: unknown } {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (e) {
    // no file yet is no error
    return { state: initial(), error: (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : e }
  }
  try {
    const raw = JSON.parse(text) as unknown
    if (!isObject(raw)) throw new Error('view.json is not an object')
    const camera = raw['camera'] === null ? null : normalizeDirection(raw['camera'])
    if (raw['camera'] !== null && camera === null) throw new Error('view.json: camera is malformed')
    if (raw['held'] !== null && !isHeldStop(raw['held'])) throw new Error('view.json: held is malformed')
    if (typeof raw['arrivedSince'] !== 'boolean') throw new Error('view.json: arrivedSince is malformed')
    return { state: { camera, held: raw['held'] as HeldStop | null, arrivedSince: raw['arrivedSince'] }, error: null }
  } catch (e) {
    return { state: initial(), error: e }
  }
}

export function createViewStore(opts: { file: string; onChange: () => void; onError: (e: unknown) => void }): ViewStore {
  const loaded = read(opts.file)
  if (loaded.error !== null) opts.onError(loaded.error)
  let state = loaded.state
  /** the held stop before each automatic batch, latest last; in memory only (UNDO's own history is too) */
  let undoable: (HeldStop | null)[] = []

  /** applies `next` when it differs: saves it (a failed save is reported, the change holds) and tells the clients */
  const commit = (next: ViewState): void => {
    if (next.camera === state.camera && next.held === state.held && next.arrivedSince === state.arrivedSince) return
    state = next
    try {
      writeFileAtomicSync(opts.file, JSON.stringify({ version: 1, ...state }))
    } catch (e) {
      opts.onError(e)
    }
    opts.onChange()
  }

  return {
    get state() {
      return state
    },
    setCamera(direction) {
      const camera = normalizeDirection(direction)
      if (camera === null) return false
      // the same direction again is no change (exactly: a slow drag sends small steps, each of which must count)
      const same = state.camera !== null && state.camera.every((n, i) => n === camera[i])
      if (!same) commit({ ...state, camera })
      return true
    },
    afterAuto(before, after, at) {
      // one entry per automatic batch, whether or not it moves the hold, and before anything can throw: each UNDO of
      // an automatic batch pops the entry of that batch
      undoable.push(state.held)
      commit({ ...state, held: holdAfterAuto(state.held, before, after, at) })
    },
    afterManual(commands) {
      undoable = []
      commit({
        ...state,
        held: releasesHold(commands) ? null : state.held,
        // a START change, or STOP DONE of the stop the owner is at (SA-R1): the ship is somewhere known again
        arrivedSince: commands.some((c) => c.type === 'location.setCurrent' || (c.type === 'stop.done' && (c as { start?: unknown }).start === true)) ? false : state.arrivedSince
      })
    },
    afterUndo() {
      if (undoable.length === 0) return
      commit({ ...state, held: undoable.pop()! })
    },
    arrived(signal) {
      if (signal.kind === 'quantum') return commit({ ...state, held: null, arrivedSince: true })
      const leaves = signal.inventory && state.held !== null && signal.locationId !== state.held.locationId
      commit({ ...state, held: leaves ? null : state.held, arrivedSince: false })
    },
    release() {
      commit({ ...state, held: null })
    }
  }
}
