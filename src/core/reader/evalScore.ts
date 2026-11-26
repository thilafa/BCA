// Scoring for the offline reader evaluation (scripts/eval-reader.mjs): how many labelled fields an engine got
// right, and what a read cost. Pure; the script does the I/O.
import type { ReadFields } from './types'

/** The labelled truth of one capture: the scored part of ReadFields. */
export interface ExpectedFields {
  title: string | null
  reward: number | null
  maxBoxSize: number | null
  objectives: {
    commodity: string | null
    scuTotal: number | null
    destinationId: string | null
    /** the pickup places and the amounts the label knows (null: not labelled); absent: the objective's pickups are not scored */
    pickups?: { locationId: string; scu: number | null }[]
  }[]
}

export const FIELD_KINDS = ['title', 'reward', 'maxBoxSize', 'commodity', 'scuTotal', 'destination', 'pickups'] as const
export type FieldKind = (typeof FIELD_KINDS)[number]

export interface FieldScore {
  /** "title", "reward", "maxBoxSize" or "objectives.<i>.<commodity|scuTotal|destination|pickups>" */
  path: string
  kind: FieldKind
  correct: boolean
}

export interface ReadScore {
  /** one entry per labelled field, in label order */
  fields: FieldScore[]
  /** objectives the read has beyond the label; they are not scored but shown */
  extraObjectives: number
}

type ReadObjective = ReadFields['objectives'][number]

/** The read lists exactly the labelled places (order and repeats do not matter) and, where the label has an amount, that amount. */
function pickupsMatch(want: NonNullable<ExpectedFields['objectives'][number]['pickups']>, got: ReadObjective): boolean {
  const read = got.pickups ?? []
  const places = new Set(read.map((p) => p.locationId))
  if (places.size !== new Set(want.map((p) => p.locationId)).size || !want.every((p) => places.has(p.locationId))) return false
  return want.every((p) => p.scu === null || read.find((r) => r.locationId === p.locationId)?.scu === p.scu)
}

const text = (s: string | null): string | null => (s === null ? null : s.trim().replace(/\s+/g, ' ').toLowerCase())

/**
 * Scores `actual` (the normalized read) against the label, field by field. Objectives are paired by position.
 * Title and commodity ignore case and spacing; the rest must match exactly. An objective's pickups are scored
 * only when the label lists them: as a set of places, plus the amounts the label gives. A null label means "nothing to
 * read here" and counts as correct only when the read found nothing. `actual` null is a failed read.
 */
export function scoreRead(expected: ExpectedFields, actual: ReadFields | null): ReadScore {
  const fields: FieldScore[] = []
  const add = (path: string, kind: FieldKind, correct: boolean): void => void fields.push({ path, kind, correct })

  add('title', 'title', actual !== null && text(actual.title) === text(expected.title))
  add('reward', 'reward', actual !== null && actual.reward === expected.reward)
  add('maxBoxSize', 'maxBoxSize', actual !== null && actual.maxBoxSize === expected.maxBoxSize)
  expected.objectives.forEach((want, i) => {
    const got = actual?.objectives[i]
    add(`objectives.${i}.commodity`, 'commodity', got !== undefined && text(got.commodity) === text(want.commodity))
    add(`objectives.${i}.scuTotal`, 'scuTotal', got !== undefined && got.scuTotal === want.scuTotal)
    add(`objectives.${i}.destination`, 'destination', got !== undefined && got.destinationId === want.destinationId)
    if (want.pickups) add(`objectives.${i}.pickups`, 'pickups', got !== undefined && pickupsMatch(want.pickups, got))
  })
  return { fields, extraObjectives: Math.max(0, (actual?.objectives.length ?? 0) - expected.objectives.length) }
}

export interface ScoreSummary {
  correct: number
  total: number
  /** correct / total; null when nothing was labelled */
  accuracy: number | null
  byKind: Record<FieldKind, { correct: number; total: number }>
}

export function summarizeScores(scores: ReadScore[]): ScoreSummary {
  const byKind = Object.fromEntries(FIELD_KINDS.map((k) => [k, { correct: 0, total: 0 }])) as ScoreSummary['byKind']
  let correct = 0
  let total = 0
  for (const f of scores.flatMap((s) => s.fields)) {
    total++
    byKind[f.kind].total++
    if (f.correct) {
      correct++
      byKind[f.kind].correct++
    }
  }
  return { correct, total, accuracy: total === 0 ? null : correct / total, byKind }
}

/**
 * USD per million tokens (input, output) as of 2026-11-26, for prompts up to 100K tokens (a contract
 * screenshot read is far below that). Update this table when the prices change; a model not listed has no cost.
 */
export const PRICES_USD_PER_MTOK: Record<string, { input: number; output: number }> = {
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 }
}

/** The cost of one read in USD, or null (shown "n/a") when the model's price or the usage is unknown. */
export function estimateCostUsd(model: string | null, usage: { input_tokens: number; output_tokens: number } | null): number | null {
  const price = model === null ? undefined : PRICES_USD_PER_MTOK[model]
  if (price === undefined || usage === null) return null
  return (usage.input_tokens * price.input + usage.output_tokens * price.output) / 1e6
}
