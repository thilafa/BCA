import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { UpdateStatus } from '@shared/protocol'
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

/** SETTINGS > ABOUT: version, update state, license, the unofficial-tool notice and the third-party notices. */
export function AboutSection({ appVersion, update }: { appVersion: string | null; update: UpdateStatus | null }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <section className="panel settings-section" aria-label="ABOUT">
      <h2 className="label">ABOUT</h2>
      <p>BCA — Beskar Cargo Assistant</p>
      <p className="label">VERSION {appVersion || '—'}</p>
      <p className="label">{update ? updateStateWords(update) : 'NO UPDATE CHANNEL'}</p>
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
