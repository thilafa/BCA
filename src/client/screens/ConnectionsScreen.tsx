import { useState } from 'react'
import type { ScreenInfo, ScreenKind } from '@shared/protocol'
import { useBca } from '../BcaProvider'
import { viewLabel } from '../nav/nav'
import '../nav/nav.css'

export interface ConnectionsScreenProps {
  /** PAIR A SCREEN: today's pairing, Settings › SECOND SCREEN */
  onPair: () => void
}

const Icon = ({ d }: { d: React.ReactNode }): React.JSX.Element => (
  <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="var(--text)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
)

const MONITOR = (
  <>
    <rect x="3" y="4" width="18" height="12" />
    <path d="M8 20h8M12 16v4" />
  </>
)
const ICONS: Record<Exclude<ScreenKind, 'window'>, React.ReactNode> = {
  tablet: (
    <>
      <rect x="4" y="3" width="16" height="18" rx="1" />
      <path d="M11 18h2" />
    </>
  ),
  phone: (
    <>
      <rect x="7" y="2" width="10" height="20" rx="1" />
      <path d="M11 19h2" />
    </>
  ),
  browser: MONITOR
}
const KIND_NAMES: Record<Exclude<ScreenKind, 'window'>, string> = { tablet: 'TABLET', phone: 'PHONE', browser: 'BROWSER' }

const shows = (s: ScreenInfo): string => viewLabel(s.view, s.hud)

const ThisScreen = (): React.JSX.Element => <span className="conn-tag">THIS SCREEN</span>

/**
 * CONNECTIONS (spec §9), from the approved docs/design/navigation/NavConnections.dc.html: the host first, tagged HOST,
 * its windows indented with the view each shows, then the LAN screens; the screen this is tagged THIS SCREEN (on the
 * PC, the window's own row: the server marks the socket it sends to, so each window knows its row).
 * Read-only: no screen sets another's view. NEW WINDOW is the PC's alone.
 */
export function ConnectionsScreen({ onPair }: ConnectionsScreenProps): React.JSX.Element {
  const { local, connections, openWindow } = useBca()
  const screens = connections?.screens ?? []
  // a PC window is named by its storage slot (WINDOW 1 is the main window), so a closed one leaves the others named;
  // a page on this PC that is no BCA window (a browser at 127.0.0.1) comes last, unnumbered
  const windows = screens.filter((s) => s.host).sort((a, b) => (a.slot ?? Infinity) - (b.slot ?? Infinity))
  /** why the last NEW WINDOW did not open; null once one did */
  const [windowError, setWindowError] = useState<string | null>(null)
  const newWindow = (): void => {
    openWindow().then(
      (ack) => setWindowError(ack.ok ? null : (ack.error ?? 'THE WINDOW DID NOT OPEN')),
      (e: unknown) => setWindowError(e instanceof Error ? e.message : 'THE WINDOW DID NOT OPEN')
    )
  }
  const lan = screens.filter((s) => !s.host)
  const count = (kind: ScreenKind): number => lan.filter((s) => s.kind === kind).length
  const seen = new Map<ScreenKind, number>()
  const lanName = (s: ScreenInfo): string => {
    const kind = s.kind === 'window' ? 'browser' : s.kind
    const n = (seen.get(kind) ?? 0) + 1
    seen.set(kind, n)
    return count(kind) > 1 ? `${KIND_NAMES[kind]} ${n}` : KIND_NAMES[kind]
  }

  return (
    <div className="conn">
      <div className="conn-head">
        <h1 className="conn-title">CONNECTIONS</h1>
        <span className="conn-fill" />
        <button type="button" className="conn-action lit" onClick={onPair}>
          PAIR A SCREEN
        </button>
        {local && (
          <button type="button" className="conn-action" onClick={newWindow}>
            NEW WINDOW
          </button>
        )}
      </div>
      {windowError !== null && (
        <p className="conn-error red" role="alert">
          {windowError}
        </p>
      )}

      <ul className="conn-list" aria-label="Screens">
        <li className="conn-row conn-host" data-row="host">
          <Icon d={MONITOR} />
          <div className="conn-main">
            <div className="conn-name-row">
              <span className="conn-name">{connections?.hostName || 'PC'}</span>
              <span className="conn-tag host">HOST</span>
            </div>
            <span className="conn-line">reads the game · closing BCA here stops every screen</span>
          </div>
          <span className="conn-count">
            {windows.length} {windows.length === 1 ? 'WINDOW' : 'WINDOWS'}
          </span>
        </li>
        {windows.map((s) => (
          <li key={s.id} className="conn-row conn-window" data-row="window">
            <div className="conn-window-main">
              <span className="conn-window-name">{s.slot === null ? 'WINDOW' : `WINDOW ${s.slot}`}</span>
              {s.you && <ThisScreen />}
            </div>
            <span className="conn-view">{shows(s)}</span>
          </li>
        ))}
        {lan.map((s) => (
          <li key={s.id} className="conn-row" data-row="lan">
            <Icon d={ICONS[s.kind === 'window' ? 'browser' : s.kind]} />
            <div className="conn-main">
              <div className="conn-name-row">
                <span className="conn-name">{lanName(s)}</span>
                {s.you && <ThisScreen />}
              </div>
              <span className="conn-line">paired · connected</span>
            </div>
            <span className="conn-view">{shows(s)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
