import { useState } from 'react'
import { matchReadCandidates } from '@core/reader/normalize'
import type { ReadResult } from '@core/reader/types'
import { useBca } from '../BcaProvider'
import { QuickFix } from './QuickFix'
import { newContractIdOf } from './readModel'

/** What the drawer reviews the read as: an active contract, a new contract, or a choice between candidates. */
type Choice =
  | { kind: 'contract'; id: string }
  /** `chosen`: the owner picked a new contract over a match, so it is not matched away again */
  | { kind: 'new'; chosen: boolean }
  | { kind: 'pick'; candidates: string[] }

const choiceFor = (candidates: string[]): Choice =>
  candidates.length === 1 ? { kind: 'contract', id: candidates[0]! } : candidates.length === 0 ? { kind: 'new', chosen: false } : { kind: 'pick', candidates }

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
  const candidatesNow = (): string[] => (state ? matchReadCandidates(read.fields, state) : [])
  const [choice, setChoice] = useState<Choice>(() => choiceFor(candidatesNow()))
  const [notice, setNotice] = useState<string | null>(null)
  const choose = (next: Choice): void => {
    setNotice(null)
    setChoice(next)
  }

  /** Re-matches before APPLY; when the drawer no longer reviews the right contract it switches and says why. */
  const beforeApply = (): boolean => {
    const candidates = candidatesNow()
    let why: string | null = null
    if (choice.kind === 'contract' && !candidates.includes(choice.id)) {
      const c = state?.contracts[choice.id]
      why = c?.status === 'active' ? `${c.title} NO LONGER MATCHES THIS READ` : `${c?.title ?? 'THE CONTRACT'} HAS ENDED`
    } else if (choice.kind === 'new' && !choice.chosen && candidates.length > 0) {
      const title = candidates.length === 1 ? (state?.contracts[candidates[0]!]?.title ?? 'A CONTRACT') : 'A MATCHING CONTRACT'
      why = `${title} IS ACTIVE NOW — CHECK THE VALUES AGAIN`
    }
    if (why === null) return true
    setChoice(choiceFor(candidates))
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

  const isNew = choice.kind === 'new'
  return (
    <QuickFix
      key={isNew ? 'new' : choice.id}
      contractId={isNew ? 'new' : choice.id}
      newContractId={newContractIdOf(read)}
      read={read}
      notice={notice}
      beforeApply={beforeApply}
      onAddAsNew={isNew ? undefined : () => choose({ kind: 'new', chosen: true })}
      onClose={onClose}
    />
  )
}
