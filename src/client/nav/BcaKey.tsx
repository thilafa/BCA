import './nav.css'

export type KeyLight = 'ok' | 'attention' | 'down'

/** the BCA key at the start of every view's top strip: the menu icon, the wordmark and the status dot (spec §6) */
export function BcaKey({ light, onOpen }: { light: KeyLight; onOpen: () => void }): React.JSX.Element {
  return (
    <button type="button" className="bca-key" aria-label="Open the BCA menu" style={{ width: 96, height: 44 }} onClick={onOpen}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
        <path d="M4 7h16M4 12h16M4 17h16" />
      </svg>
      <span className="bca-key-word">BCA</span>
      <span className={`bca-key-dot ${light}`} />
    </button>
  )
}
