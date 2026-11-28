import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CHANGE_ON_PC, type UpdateStatus } from '@shared/protocol'
import type { AckResult } from '../connection'
import { updateStateWords } from './UpdateChip'

export const UNOFFICIAL_NOTICE = 'BCA is an unofficial Star Citizen community tool, not endorsed by or affiliated with Cloud Imperium Games or Roberts Space Industries.'

type Notices = { state: 'loading' } | { state: 'error' } | { state: 'ready'; text: string }

/**
 * The third-party notices in a modal; fetched from the server (which holds the files) when it opens. It is rendered
 * into <body>: inside the ABOUT section (a clipped, isolated panel) it would be cut to the section and painted under
 * the page. Only its body scrolls; CLOSE, Escape and a click on the backdrop close it.
 */
function NoticesModal({ onClose }: { onClose: () => void }): React.JSX.Element {
  const [notices, setNotices] = useState<Notices>({ state: 'loading' })
  const titleId = useId()
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => closeRef.current?.focus(), [])

  useEffect(() => {
    const controller = new AbortController()
    fetch('/notices', { credentials: 'same-origin', signal: controller.signal })
      .then(async (r) => (r.ok ? r.text() : Promise.reject(new Error('notices request failed'))))
      .then((text) => setNotices({ state: 'ready', text }))
      .catch(() => {
        if (!controller.signal.aborted) setNotices({ state: 'error' })
      })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return createPortal(
    <div
      className="notices-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="notices-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="notices-head">
          <h2 id={titleId} className="label">
            THIRD-PARTY NOTICES
          </h2>
          <button ref={closeRef} type="button" className="touch-target primary notices-close" onClick={onClose}>
            CLOSE
          </button>
        </div>
        <div className="notices-body">
          {notices.state === 'loading' && <p className="label">LOADING NOTICES…</p>}
          {notices.state === 'error' && <p className="label red-text">NOTICES UNAVAILABLE</p>}
          {notices.state === 'ready' && <pre className="notices-text mono">{notices.text}</pre>}
        </div>
      </div>
    </div>,
    document.body
  )
}

export const UP_TO_DATE_AFTER_CHECK = 'BCA IS UP TO DATE'

/**
 * Where a CHECK FOR UPDATES click is: asked (sent, its 'checking' not seen yet), checking (seen), done (it ended in
 * 'none': the status line says UP_TO_DATE_AFTER_CHECK until the state changes from 'none' again).
 */
type ManualCheck = 'asked' | 'checking' | 'done' | null

/** The manual check's next step when the update state becomes `state`. */
function nextManualCheck(phase: ManualCheck, state: UpdateStatus['state']): ManualCheck {
  if (phase === null) return null
  if (state === 'checking') return phase === 'done' ? null : 'checking'
  if (state === 'none') return phase === 'checking' || phase === 'done' ? 'done' : phase
  return null
}

const CHECK_BLOCKED: ReadonlySet<UpdateStatus['state']> = new Set(['disabled', 'checking', 'downloading', 'ready'])

/**
 * SETTINGS > ABOUT: version, update state, CHECK FOR UPDATES, license, the unofficial-tool notice and the third-party
 * notices. `onCheckUpdate` is absent on a tablet: only this PC checks (update.check is loopback-only).
 */
export function AboutSection({
  appVersion,
  update,
  onCheckUpdate
}: {
  appVersion: string | null
  update: UpdateStatus | null
  onCheckUpdate?: () => Promise<AckResult>
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [manual, setManual] = useState<ManualCheck>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const state = update?.state ?? null

  useEffect(() => {
    if (state !== null) setManual((phase) => nextManualCheck(phase, state))
  }, [state])

  const check = async (): Promise<void> => {
    if (!onCheckUpdate) return
    setError(null)
    setBusy(true)
    setManual('asked')
    try {
      const r = await onCheckUpdate()
      if (!r.ok) {
        setManual(null)
        setError(r.error ?? 'COULD NOT CHECK FOR UPDATES')
      }
    } catch (e) {
      setManual(null)
      setError(e instanceof Error ? e.message : 'COULD NOT CHECK FOR UPDATES')
    } finally {
      setBusy(false)
    }
  }

  const words = !update ? 'NO UPDATE CHANNEL' : manual === 'done' && update.state === 'none' ? UP_TO_DATE_AFTER_CHECK : updateStateWords(update)
  const canCheck = onCheckUpdate !== undefined && update !== null && !CHECK_BLOCKED.has(update.state) && !busy
  return (
    <section className="panel settings-section" aria-label="ABOUT">
      <h2 className="label">ABOUT</h2>
      <p>BCA — Beskar Cargo Assistant</p>
      <p className="label">VERSION {appVersion || '—'}</p>
      <div className="settings-row about-update">
        <p className="label" data-testid="update-words">
          {words}
        </p>
        <button type="button" className="touch-target" disabled={!canCheck} onClick={() => void check()}>
          CHECK FOR UPDATES
        </button>
      </div>
      {!onCheckUpdate && <p className="label">{CHANGE_ON_PC}</p>}
      {error && (
        <div className="banner red" role="alert">
          <span>{error}</span>
        </div>
      )}
      <p className="label">MIT LICENSE</p>
      <p className="label">github.com/thilafa/BCA</p>
      <p>{UNOFFICIAL_NOTICE}</p>
      <button type="button" className="touch-target primary" onClick={() => setOpen(true)}>
        THIRD-PARTY NOTICES
      </button>
      {open && <NoticesModal onClose={() => setOpen(false)} />}
    </section>
  )
}
