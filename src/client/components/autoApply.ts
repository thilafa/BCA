import type { Location } from '@core/data/reference'
import type { Command } from '@core/model/commands'
import type { AppState, Contract } from '@core/model/types'
import { endedContractsWithReadTitle, matchReadCandidates } from '@core/reader/normalize'
import type { ReadResult } from '@core/reader/types'
import { applyFixEdits, buildFixCommands, fixProblems, type FixObjective, type FixValues } from './manifest/manifestModel'
import { initialSkips, planLegs, skippedOf } from './readLegs'
import { checkReadTarget, draftFromRead, fixFrame, hasReadData, newContractIdOf, readTargets, type ReadDraft } from './readModel'

/** Why a read is not added on its own and opens the review instead. */
export type AutoApplyBlock =
  /** nothing was read */
  | 'no-data'
  /** the reader warned (a fallback engine, a missing key or workspace, a note such as a placeholder) */
  | 'warning'
  /** a field is uncertain (amber) */
  | 'uncertain'
  /** the read fits several active contracts */
  | 'ambiguous'
  /** the read disagrees with a stored value, or with a contract of the same title */
  | 'contradicts'
  /** a pickup amount would pass the contract total, or a known pickup amount would become unknown (WAS n) */
  | 'pickup-warning'
  /** the read was applied already */
  | 'already-applied'
  /** the read only confirms what the contract holds */
  | 'nothing-to-apply'
  /** the values cannot be applied as they are */
  | 'invalid'
  /** a matched contract would get a place assumed from the game's placeholder, which only the review shows */
  | 'assumed'
  /** a new contract's objective has no pickup or no destination */
  | 'incomplete'
  /** the read has the title of a contract that has ended (abandoned, failed or completed), or its CAPTURE target ended */
  | 'ended'
  /** a CAPTURE that fills an open contract editor: never applied from anywhere else */
  | 'fill'
  /** a CAPTURE on one contract whose read's title is neither that contract's nor another active contract's (RRF-R1) */
  | 'mismatch'

/** `redirectedFrom`: the contract CAPTURE was pressed on, when the read was another contract's and went there (RRF-R1) */
export type AutoApplyPlan =
  | { ok: true; kind: 'added' | 'updated'; contractId: string; title: string; commands: Command[]; redirectedFrom?: string }
  | { ok: false; reason: AutoApplyBlock }

const blocked = (reason: AutoApplyBlock): AutoApplyPlan => ({ ok: false, reason })

/** A value the contract already holds (not one it lacks) that the read's value differs from. */
const differs = (current: unknown, value: unknown): boolean => {
  if (current === null || current === undefined || current === '') return false
  if (typeof current === 'string' && typeof value === 'string') return current.trim().toLowerCase() !== value.trim().toLowerCase()
  return current !== value
}

/** The read changes a value the matched contract already has (see QuickFix's WAS), or a single pickup where the objective has several. */
function contradicts(contract: Contract, base: FixValues, draft: ReadDraft): boolean {
  const { edits } = draft
  if (edits.reward !== undefined && differs(base.reward, edits.reward)) return true
  if (edits.maxBoxSize !== undefined && differs(base.maxBoxSize, edits.maxBoxSize)) return true
  for (const [id, e] of Object.entries(edits.objectives)) {
    const live = contract.objectives.find((o) => o.id === id)
    // several pickups are not one pickup field: Quick Fix sends nothing for it
    if (e.pickup !== undefined && live && live.pickups.length > 1) return true
    for (const field of Object.keys(e) as (keyof FixObjective)[]) if (differs(base.objectives[id]?.[field], e[field])) return true
  }
  return false
}

/**
 * Whether a finished read is added without a review, and with which commands: exactly those Quick Fix's APPLY
 * sends for the read untouched. Only a clean read is: no warning, no uncertain field, one place it belongs (a new
 * contract nothing else is titled like, or one active contract it only confirms or fills), no pickup warning,
 * and something to apply. Anything else opens the review.
 */
export function planAutoApply(read: ReadResult, state: AppState, locations: Map<string, Location>, acceptedAt: string): AutoApplyPlan {
  const { fields } = read
  if (!hasReadData(read)) return blocked('no-data')
  if (read.error) return blocked('warning')
  if (fields.uncertain.length > 0) return blocked('uncertain')
  const newId = newContractIdOf(read)
  if (state.contracts[newId]) return blocked('already-applied')
  let contract: Contract | null
  if (read.target) {
    // a CAPTURE for one contract: the contract is given (and it must still be active)
    if (read.target.mode === 'fill') return blocked('fill')
    const given = Object.hasOwn(state.contracts, read.target.contractId) ? state.contracts[read.target.contractId] : undefined
    if (!given) return blocked('invalid')
    // unless the read's title names another contract: the screen showed that one (RRF-R1). It goes there by the rules
    // of an untargeted read, and only when they pick that same contract
    const check = checkReadTarget(read, state)
    if (check.kind === 'others') return blocked('ambiguous')
    if (check.kind === 'unmatched') return blocked('mismatch')
    if (check.kind === 'other') {
      const { target: _asked, ...untargeted } = read
      const there = planAutoApply(untargeted, state, locations, acceptedAt)
      if (!there.ok) return there
      return there.contractId === check.id ? { ...there, redirectedFrom: given.id } : blocked('mismatch')
    }
    if (given.status !== 'active') return blocked('ended')
    contract = given
  } else {
    const candidates = matchReadCandidates(fields, state)
    if (candidates.length > 1) return blocked('ambiguous')
    contract = candidates.length === 1 ? (state.contracts[candidates[0]!] ?? null) : null
    // a contract of the same title that ended is never a new one: restoring it, or choosing what to do about a
    // completed one, is the owner's call in the review (owner rule, 2026-11-30)
    if (!contract) {
      const ended = endedContractsWithReadTitle(fields, state)
      if (ended.restorable.length > 0 || ended.completed.length > 0) return blocked('ended')
    }
  }
  // a new contract, and a contract the log gave no objectives (the game logged none), get every objective read: each
  // needs its pickup and destination. A matched contract with objectives only fills what was read
  const bare = contract !== null && contract.objectives.length === 0
  const placed = (o: (typeof fields.objectives)[number]): boolean => o.pickupId !== null || (o.pickups ?? []).some((p) => p.locationId !== null)
  if ((!contract || bare) && fields.objectives.some((o) => o.destinationId === null || !placed(o))) return blocked('incomplete')
  // an assumed place on a matched contract is shown only in the review
  const assumed = fields.objectives.some((o) => o.destinationAssumed !== undefined || (o.pickups ?? []).some((p) => p.assumed !== undefined))
  if (contract && assumed) return blocked('assumed')
  // every read objective lands on one of the contract's, and every objective of the contract is read
  if (contract && !bare && fields.objectives.length !== contract.objectives.length) return blocked('contradicts')

  const { base, objectiveIds } = fixFrame(contract, contract === null, newId, fields.objectives.length)
  const draft = draftFromRead(read, readTargets(read, contract, objectiveIds))
  if (contract && contradicts(contract, base, draft)) return blocked('contradicts')
  const skipped = initialSkips(draft.legs)
  const now = applyFixEdits(base, draft.edits, objectiveIds)
  for (const [id, proposals] of Object.entries(draft.legs)) {
    const live = contract?.objectives.find((o) => o.id === id)
    const target = contract && live ? { contract, objective: live, collected: state.collected } : null
    const { rows } = planLegs(target, now.objectives[id]?.scuTotal ?? live?.scuTotal ?? null, proposals, skippedOf(skipped, id))
    if (rows.some((r) => r.over !== null || r.was !== null)) return blocked('pickup-warning')
    if (rows.some((r) => r.disagrees || r.kind === 'unrecognized')) return blocked('contradicts')
  }

  const problems = fixProblems(contract, draft.edits)
  if (Object.keys(problems.commodity).length > 0 || problems.reward !== null) return blocked('invalid')
  const commands = buildFixCommands({ contract, newId, acceptedAt, now, edits: draft.edits, locations, title: draft.title, legs: draft.legs, skipped, collected: state.collected, raw: draft.raw })
  if (commands.length === 0) return blocked('nothing-to-apply')
  // a bare contract gets every objective read, or the read waits for the review
  if (bare && commands.filter((c) => c.type === 'objective.added').length !== fields.objectives.length) return blocked('incomplete')
  const added = commands[0]!.type === 'contract.manual' ? commands[0]!.contract : null
  if (contract) return { ok: true, kind: 'updated', contractId: contract.id, title: contract.title, commands }
  return added ? { ok: true, kind: 'added', contractId: added.id, title: added.title, commands } : blocked('invalid')
}
