import { useEffect, useState } from 'react'
import type { UpdateStatus } from '@shared/protocol'
import { updateStateWords } from './UpdateChip'

export const UNOFFICIAL_NOTICE = 'BCA is an unofficial Star Citizen community tool, not endorsed by or affiliated with Cloud Imperium Games or Roberts Space Industries.'

type Notices = { state: 'loading' } | { state: 'error' } | { state: 'ready'; text: string }

/** The third-party notices in a scrollable panel; fetched from the server (which holds the files) when it opens. */
function NoticesPanel({ onClose }: { onClose: () => void }): React.JSX.Element {
  const [notices, setNotices] = useState<Notices>({ state: 'loading' })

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

  return (
    <div className="notices-backdrop">
      <div className="panel notices-panel" role="dialog" aria-modal="true" aria-label="THIRD-PARTY NOTICES">
        <div className="notices-head">
          <h2 className="label">THIRD-PARTY NOTICES</h2>
          <button type="button" className="touch-target primary" onClick={onClose}>
            CLOSE
          </button>
        </div>
        {notices.state === 'loading' && <p className="label">LOADING NOTICES…</p>}
        {notices.state === 'error' && <p className="label red-text">NOTICES UNAVAILABLE</p>}
        {notices.state === 'ready' && <pre className="notices-text mono">{notices.text}</pre>}
      </div>
    </div>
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
      {open && <NoticesPanel onClose={() => setOpen(false)} />}
    </section>
  )
}
