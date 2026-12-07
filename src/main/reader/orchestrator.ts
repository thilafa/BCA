// Runs a contract read: the configured AI engine first, PaddleOCR as the fallback, then normalization and the
// match against the current contracts.
import { randomUUID } from 'node:crypto'
import type { ReferenceData } from '../../core/data/reference'
import type { AppState } from '../../core/model/types'
import { LOCATION_FRESH_MS } from '../../core/reader/freight/apply'
import { matchReadToContract, normalizeRead, readNotes } from '../../core/reader/normalize'
import type { RawRead, ReadFields, ReadResult, Reader } from '../../core/reader/types'
import type { ReaderProvider } from '../../shared/protocol'
import { READER_ERRORS, ReaderMisconfigured } from './engine'

type EngineId = ReadResult['engine']

export interface OrchestratorDeps {
  engines: Record<EngineId, Reader>
  provider: () => ReaderProvider
  ref: ReferenceData
  state: () => AppState
  /** milliseconds, for ReadResult.ms */
  now?: () => number
  newId?: () => string
  clock?: () => Date
  /** told about each engine failure, e.g. for the main-process log; reader errors carry only scrubbed messages */
  onEngineError?: (engine: EngineId, error: unknown) => void
  /**
   * The crop as an AI engine may receive it (fitForAi: bounded size); OCR always gets the crop as captured.
   * Throwing counts as that engine failing. Absent = the crop as captured.
   */
  prepareAiImage?: (png: Uint8Array) => Uint8Array
}

/** The engines to try, in order, for a provider setting: the chosen AI with OCR behind it, or OCR alone. */
export function engineOrder(provider: ReaderProvider): EngineId[] {
  return provider === 'ocr' ? ['paddle'] : [provider, 'paddle']
}

const emptyFields = (): ReadFields => ({ title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] })

/** A read that produced nothing (e.g. the capture failed): empty fields and the error, for every client's banner. */
export function failedRead(error: string, deps: Pick<OrchestratorDeps, 'provider' | 'newId' | 'clock'>): ReadResult {
  return {
    id: (deps.newId ?? randomUUID)(),
    at: (deps.clock?.() ?? new Date()).toISOString(),
    engine: engineOrder(deps.provider())[0]!,
    model: null,
    ms: 0,
    fields: emptyFields(),
    matchedContractId: null,
    error
  }
}

/**
 * Where the owner is at `readAt`: the current location when it was set (START or the log) within LOCATION_FRESH_MS
 * of the read, else null. A late read (a hotkey hours later, a CAPTURE after flying on) never resolves the game's
 * location placeholder to a place the owner has left.
 */
function freshLocation(state: AppState, readAt: string): string | null {
  const set = state.currentLocationSet
  if (state.currentLocation === null || !set) return null
  return Date.parse(readAt) - Date.parse(set.at) <= LOCATION_FRESH_MS ? state.currentLocation : null
}

/**
 * Reads the contract in `png` with the first engine that is available and succeeds. `error` is the banner text:
 * every engine tried before it that failed or was skipped, as "<engine>: <ErrorName>" (never the error's
 * message; a skipped engine is "ReaderUnavailable", so the owner sees the AI did not run) except a setup the
 * owner can fix, given as its message (ReaderMisconfigured), then the reading engine's note (e.g. nothing
 * recognized) and the read's notes (see readNotes), joined with "; ".
 */
export async function readContract(png: Uint8Array, deps: OrchestratorDeps): Promise<ReadResult> {
  const now = deps.now ?? (() => performance.now())
  const started = now()
  const { ref } = deps
  const hints = { locations: ref.locations.map((l) => l.name), commodities: ref.commodities.map((c) => c.name) }
  /** engines that failed or were skipped, in engine order */
  const problems: string[] = []
  const order = engineOrder(deps.provider())

  for (const id of order) {
    const engine = deps.engines[id]
    if (!(await engine.available().catch(() => false))) {
      problems.push(`${id}: ReaderUnavailable`)
      continue
    }
    let raw: RawRead
    try {
      const image = id === 'paddle' || !deps.prepareAiImage ? png : deps.prepareAiImage(png)
      raw = await engine.read(image, hints)
    } catch (e) {
      const name = READER_ERRORS.some((type) => e instanceof type) ? (e as Error).name : 'ReaderFailed'
      problems.push(e instanceof ReaderMisconfigured ? e.message : `${id}: ${name}`)
      deps.onEngineError?.(id, e)
      continue
    }
    const state = deps.state()
    const ship = ref.ships.find((s) => s.name === state.shipName) ?? null
    const at = (deps.clock?.() ?? new Date()).toISOString()
    const fields = normalizeRead(raw, ref, ship, freshLocation(state, at))
    const remarks = [...problems, ...(raw.note ? [raw.note] : []), ...readNotes(fields)]
    return {
      id: (deps.newId ?? randomUUID)(),
      at,
      engine: id,
      model: raw.model ?? null,
      ms: Math.round(now() - started),
      fields,
      matchedContractId: matchReadToContract(fields, state),
      ...(remarks.length > 0 ? { error: remarks.join('; ') } : {})
    }
  }

  return { ...failedRead(problems.join('; '), deps), engine: order[order.length - 1]!, ms: Math.round(now() - started) }
}
