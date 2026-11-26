import type { AppState } from '@core/model/types'
import type { ReadResult } from '@core/reader/types'
import type { FixEdits, FixObjective } from './manifest/manifestModel'

export const ENGINE_LABELS: Record<ReadResult['engine'], string> = { claude: 'CLAUDE', openai: 'OPENAI', paddle: 'OCR' }

/** A read that produced something to review. Without it only the banner's error is useful. */
export const hasReadData = (read: ReadResult): boolean => read.fields.title !== null || read.fields.reward !== null || read.fields.objectives.length > 0

/** The active contract a read belongs to (it may have ended since the read), or null for a read of a new contract. */
export function matchedContractOf(read: ReadResult, state: AppState | null): string | null {
  const id = read.matchedContractId
  return id !== null && state?.contracts[id]?.status === 'active' ? id : null
}

/** Objective ids a new contract's draft uses; a read with several objectives drafts one each. */
export const newObjectiveIds = (newId: string, count: number): string[] => Array.from({ length: Math.max(1, count) }, (_, i) => `${newId}:${i}`)

export type FixField = keyof FixObjective

export interface ReadDraft {
  /** what the owner is asked to review; applying it is the only way a read changes state */
  edits: FixEdits
  /** field keys the reader was unsure of: "reward", "maxBoxSize", "<objectiveId>.<commodity|scuTotal|pickup|destination>" */
  uncertain: Set<string>
  /** the read's own text per objective, for the pickers' "LOG READ" line */
  raw: Record<string, { pickup: string | null; destination: string | null }>
  /** the title read from the screen; names a new contract */
  title: string | null
}

const FIELD_OF: Record<string, FixField> = { commodity: 'commodity', scuTotal: 'scuTotal', pickup: 'pickup', destination: 'destination' }

/**
 * Prefills Quick Fix from a read. `targets` are the objective ids the read's objectives go to, by read index
 * (null where the read has more objectives than the contract). Only values the read established are
 * prefilled, so a field it could not read keeps the contract's value.
 */
export function draftFromRead(read: ReadResult, targets: (string | null)[]): ReadDraft {
  const { fields } = read
  const edits: FixEdits = { objectives: {} }
  if (fields.reward !== null) edits.reward = String(fields.reward)
  if (fields.maxBoxSize !== null) edits.maxBoxSize = fields.maxBoxSize
  const uncertain = new Set<string>()
  if (fields.uncertain.includes('reward')) uncertain.add('reward')
  if (fields.uncertain.includes('maxBoxSize')) uncertain.add('maxBoxSize')
  const raw: ReadDraft['raw'] = {}
  fields.objectives.forEach((o, i) => {
    const id = targets[i]
    if (!id) return
    const e: Partial<FixObjective> = {}
    if (o.commodity !== null) e.commodity = o.commodity
    if (o.scuTotal !== null) e.scuTotal = o.scuTotal
    if (o.pickupId !== null) e.pickup = o.pickupId
    if (o.destinationId !== null) e.destination = o.destinationId
    edits.objectives[id] = e
    raw[id] = { pickup: o.rawPickup, destination: o.rawDestination }
    for (const path of fields.uncertain) {
      const m = /^objectives\.(\d+)\.(\w+)$/.exec(path)
      const field = m && Number(m[1]) === i ? FIELD_OF[m[2]!] : undefined
      if (field) uncertain.add(`${id}.${field}`)
    }
  })
  return { edits, uncertain, raw, title: fields.title }
}

/** Pairs each read objective with an objective of the matched contract: same commodity, destination and SCU first, then in order. */
export function pairObjectives(read: ReadResult, contract: AppState['contracts'][string]): (string | null)[] {
  const free = [...contract.objectives]
  const take = (pred: (o: (typeof free)[number]) => boolean): string | null => {
    const at = free.findIndex(pred)
    return at < 0 ? null : free.splice(at, 1)[0]!.id
  }
  const exact = read.fields.objectives.map((r) =>
    take((o) => r.commodity?.toLowerCase() === o.commodity.toLowerCase() && r.destinationId === o.destination && r.scuTotal === o.scuTotal)
  )
  return exact.map((id) => id ?? take(() => true))
}
