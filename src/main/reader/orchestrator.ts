// Runs a contract read: the configured AI engine first, PaddleOCR as the fallback, then normalization and the
// match against the current contracts.
import { randomUUID } from 'node:crypto'
import type { ReferenceData } from '../../core/data/reference'
import type { AppState } from '../../core/model/types'
import { matchReadToContract, normalizeRead } from '../../core/reader/normalize'
import type { RawRead, ReadFields, ReadResult, Reader } from '../../core/reader/types'
import type { ReaderProvider } from '../../shared/protocol'
import { ReaderFailed, ReaderRefused, ReaderTimeout, ReaderUnavailable } from './engine'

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
}

const READER_ERRORS = [ReaderUnavailable, ReaderRefused, ReaderTimeout, ReaderFailed]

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
 * Reads the contract in `png` with the first engine that is available and succeeds. Each failed engine is
 * named in `error` as "<engine>: <ErrorName>" (never with the error's message); engines skipped as unavailable
 * are named only when no engine read anything.
 */
export async function readContract(png: Uint8Array, deps: OrchestratorDeps): Promise<ReadResult> {
  const now = deps.now ?? (() => performance.now())
  const started = now()
  const { ref } = deps
  const hints = { locations: ref.locations.map((l) => l.name), commodities: ref.commodities.map((c) => c.name) }
  /** in engine order; skipped engines are reported only when nothing was read */
  const problems: { text: string; skipped: boolean }[] = []
  const order = engineOrder(deps.provider())

  for (const id of order) {
    const engine = deps.engines[id]
    if (!(await engine.available().catch(() => false))) {
      problems.push({ text: `${id}: ReaderUnavailable`, skipped: true })
      continue
    }
    let raw: RawRead
    try {
      raw = await engine.read(png, hints)
    } catch (e) {
      const name = READER_ERRORS.some((type) => e instanceof type) ? (e as Error).name : 'ReaderFailed'
      problems.push({ text: `${id}: ${name}`, skipped: false })
      deps.onEngineError?.(id, e)
      continue
    }
    const failures = problems.filter((p) => !p.skipped).map((p) => p.text)
    const state = deps.state()
    const ship = ref.ships.find((s) => s.name === state.shipName) ?? null
    const fields = normalizeRead(raw, ref, ship)
    return {
      id: (deps.newId ?? randomUUID)(),
      at: (deps.clock?.() ?? new Date()).toISOString(),
      engine: id,
      model: raw.model ?? null,
      ms: Math.round(now() - started),
      fields,
      matchedContractId: matchReadToContract(fields, state),
      ...(failures.length > 0 ? { error: failures.join('; ') } : {})
    }
  }

  return { ...failedRead(problems.map((p) => p.text).join('; '), deps), engine: order[order.length - 1]!, ms: Math.round(now() - started) }
}
