// COMPLETE CONTRACT (2026-12-08, rulings CC-R1..CC-R5): what the owner's completion asks about, and which finished
// contracts FINISHED may RESTORE. Pure: the reducer and the client share it.
import type { AppState, Contract, Provenance } from './types'

/** the incoming values a provenance entry has seen (a state file from before seenIncoming kept only the last) */
const seenOn = (p: Provenance | undefined): unknown[] => (p ? (p.seenIncoming ?? (p.lastIncoming === undefined ? [] : [p.lastIncoming])) : [])

/**
 * RESTORE in FINISHED (RA-R3, CC-R3): an abandoned contract, or one the owner completed (COMPLETE CONTRACT, MARK
 * COMPLETE) while the game log has reported neither that completion nor a payment for it: then the log is the truth.
 */
export function canRestore(c: Pick<Contract, 'status' | 'provenance' | 'awarded'>): boolean {
  if (c.status === 'abandoned') return true
  // a payment the log reports means the game finished it too (CC-R10)
  if (c.status !== 'completed' || c.awarded) return false
  const p = c.provenance.status
  return p?.origin === 'user' && !seenOn(p).includes('completed')
}

/** what COMPLETE CONTRACT asks about: the SCU aboard it delivers, the SCU never picked up it leaves, the reward */
export interface CompletionSummary {
  aboard: number
  notPickedUp: number
  /** the reward the contract shows (the log's payment when one was seen); null: not known */
  reward: number | null
}

export function completionSummary(state: Pick<AppState, 'aboard' | 'delivered'>, c: Pick<Contract, 'objectives' | 'reward' | 'awarded'>): CompletionSummary {
  let aboard = 0
  let notPickedUp = 0
  for (const o of c.objectives) {
    const on = state.aboard[o.id] ?? 0
    aboard += on
    notPickedUp += Math.max(0, o.scuTotal - on - (state.delivered[o.id] ?? 0))
  }
  return { aboard, notPickedUp, reward: c.awarded?.amount ?? c.reward }
}
