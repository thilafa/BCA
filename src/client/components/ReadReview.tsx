import { useState } from 'react'
import type { AppState } from '@core/model/types'
import { endedContractsWithReadTitle, matchReadCandidates } from '@core/reader/normalize'
import type { ReadResult } from '@core/reader/types'
import { useBca } from '../BcaProvider'
import { QuickFix } from './QuickFix'
import { newContractIdOf } from './readModel'

/**
 * What the drawer reviews the read as: an active contract, a new contract, a choice between candidates, an ended
 * contract of the read's title that APPLY restores, or a prompt about completed ones (never changed).
 */
export type Choice =
  | { kind: 'contract'; id: string }
  /** `chosen`: the owner picked a new contract over a match, so it is not matched away again */
  | { kind: 'new'; chosen: boolean }
  | { kind: 'pick'; candidates: string[] }
  | { kind: 'restore'; id: string }
  | { kind: 'completed'; ids: string[] }

const choiceFor = (candidates: string[]): Choice =>
  candidates.length === 1 ? { kind: 'contract', id: candidates[0]! } : candidates.length === 0 ? { kind: 'new', chosen: false } : { kind: 'pick', candidates }

/**
 * The owner rule (CF-R1 to CF-R4): an active contract with the read's title, else an abandoned or failed one of
 * this run (restored by APPLY), else the completed ones (a prompt), else a new contract.
 */
export function readChoice(read: ReadResult, state: AppState | null): Choice {
  if (!state) return { kind: 'new', chosen: false }
  const candidates = matchReadCandidates(read.fields, state)
  if (candidates.length > 0) return choiceFor(candidates)
  const ended = endedContractsWithReadTitle(read.fields, state)
  if (ended.restorable.length > 0) return { kind: 'restore', id: ended.restorable[0]! }
  if (ended.completed.length > 0) return { kind: 'completed', ids: ended.completed }
  return { kind: 'new', chosen: false }
}

const sameChoice = (a: Choice, b: Choice): boolean => JSON.stringify(a) === JSON.stringify(b)

export interface ReadReviewProps {
  read: ReadResult
  onClose: () => void
}

/**
 * Reviews a screen read in Quick Fix. The read is matched against the contracts as they are when the drawer
 * opens and again right before APPLY: a contract the log created after the read is found, and one that ended
 * is not written to. Several candidates are offered to pick from, and a matched read can be added as new instead.
 */
export function ReadReview({ read, onClose }: ReadReviewProps): React.JSX.Element {
  const { state, locations } = useBca()
  const [choice, setChoice] = useState<Choice>(() => readChoice(read, state))
  const [notice, setNotice] = useState<string | null>(null)
  const choose = (next: Choice): void => {
    setNotice(null)
    setChoice(next)
  }

  /** Re-matches before APPLY; when the drawer no longer reviews the right contract it switches and says why. */
  const beforeApply = (): boolean => {
    const next = readChoice(read, state)
    const titleOf = (id: string): string => state?.contracts[id]?.title ?? 'THE CONTRACT'
    let why: string | null = null
    if (choice.kind === 'contract' && !(next.kind === 'contract' && next.id === choice.id) && !(next.kind === 'pick' && next.candidates.includes(choice.id))) {
      const c = state?.contracts[choice.id]
      why = c?.status === 'active' ? `${c.title} NO LONGER MATCHES THIS READ` : `${c?.title ?? 'THE CONTRACT'} HAS ENDED`
    } else if (choice.kind === 'new' && !choice.chosen && next.kind !== 'new') {
      if (next.kind === 'completed') why = `${titleOf(next.ids[0]!)} IS COMPLETED — CHOOSE AGAIN`
      else if (next.kind === 'restore') why = `${titleOf(next.id)} HAS ENDED — CHECK THE VALUES AGAIN`
      else why = `${next.kind === 'contract' ? titleOf(next.id) : 'A MATCHING CONTRACT'} IS ACTIVE NOW — CHECK THE VALUES AGAIN`
    } else if (choice.kind === 'restore' && !sameChoice(next, choice)) {
      why = `${titleOf(choice.id)} CHANGED — CHECK THE VALUES AGAIN`
    }
    if (why === null) return true
    setChoice(next)
    setNotice(why)
    return false
  }

  if (choice.kind === 'pick') {
    const nameOf = (id: string | null): string => (id === null ? '?' : (locations.find((l) => l.id === id)?.name ?? id))
    return (
      <aside className="drawer panel" role="dialog" aria-label="Which contract?">
        <header className="drawer-head">
          <div>
            <h2>WHICH CONTRACT?</h2>
            <p className="label">THIS READ FITS {choice.candidates.length} ACTIVE CONTRACTS</p>
          </div>
          <button type="button" className="touch-target" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </header>
        {notice && (
          <p role="status" className="amber">
            {notice}
          </p>
        )}
        <div className="drawer-body">
          {choice.candidates.map((id) => {
            const c = state?.contracts[id]
            if (!c) return null
            const objectives = c.objectives.map((o) => `${o.commodity} ${o.scuTotal} SCU → ${nameOf(o.destination)}`).join(' / ')
            const accepted = new Date(c.acceptedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            return (
              <button key={id} type="button" className="touch-target" onClick={() => choose({ kind: 'contract', id })}>
                {`${c.title} · ${objectives || 'NO OBJECTIVES'} · ACCEPTED ${accepted}`}
              </button>
            )
          })}
        </div>
        <footer className="drawer-foot">
          <button type="button" className="touch-target" onClick={() => choose({ kind: 'new', chosen: true })}>
            ADD AS NEW CONTRACT
          </button>
          <button type="button" className="touch-target" onClick={onClose}>
            DISCARD
          </button>
        </footer>
      </aside>
    )
  }

  if (choice.kind === 'completed') {
    const titles = [...new Set(choice.ids.map((id) => state?.contracts[id]?.title ?? id))]
    return (
      <aside className="drawer panel" role="dialog" aria-label="Completed contract">
        <header className="drawer-head">
          <div>
            <h2>ALREADY COMPLETED</h2>
            <p className="label mono">{titles.join(' · ')}</p>
          </div>
          <button type="button" className="touch-target" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </header>
        {notice && (
          <p role="status" className="amber">
            {notice}
          </p>
        )}
        <div className="drawer-body">
          <p className="amber">A CONTRACT WITH THIS TITLE IS COMPLETED — A READ NEVER CHANGES IT (HISTORY AND EARNINGS).</p>
          <p className="label">ADD THE READ AS A NEW CONTRACT ONLY IF THIS IS ANOTHER OFFER.</p>
        </div>
        <footer className="drawer-foot">
          <button type="button" className="touch-target" onClick={() => choose({ kind: 'new', chosen: true })}>
            ADD AS NEW CONTRACT
          </button>
          <button type="button" className="touch-target" onClick={onClose}>
            DISCARD
          </button>
        </footer>
      </aside>
    )
  }

  const isNew = choice.kind === 'new'
  const restoring = choice.kind === 'restore' ? (state?.contracts[choice.id] ?? null) : null
  const restoreNotice = restoring ? `${restoring.status.toUpperCase()} — APPLY RESTORES IT TO ACTIVE` : null
  return (
    <QuickFix
      key={isNew ? 'new' : `${choice.kind}:${choice.id}`}
      contractId={isNew ? 'new' : choice.id}
      newContractId={newContractIdOf(read)}
      read={read}
      notice={notice ?? restoreNotice}
      restore={restoring !== null}
      beforeApply={beforeApply}
      onAddAsNew={isNew ? undefined : () => choose({ kind: 'new', chosen: true })}
      onClose={onClose}
    />
  )
}
