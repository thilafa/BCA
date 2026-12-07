import { useState } from 'react'
import type { AwayDevice, ScreenInfo, ScreenKind } from '@shared/protocol'
import { useBca } from '../BcaProvider'
import { viewLabel } from '../nav/nav'
import '../nav/nav.css'

export interface ConnectionsScreenProps {
  /** PAIR A SCREEN: today's pairing, Settings › SECOND SCREEN */
  onPair: () => void
}

const Icon = ({ d, dim = false }: { d: React.ReactNode; dim?: boolean }): React.JSX.Element => (
  <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke={dim ? 'var(--steel)' : 'var(--text)'} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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

const shows = (s: ScreenInfo | AwayDevice): string => viewLabel(s.view, s.hud)

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
/** when an away device was last seen: the time today, else the day (and the year when it is not this one) */
export function lastSeenText(iso: string, now: Date = new Date()): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  if (at.toDateString() === now.toDateString()) return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
  const day = `${at.getDate()} ${MONTHS[at.getMonth()]}`
  return at.getFullYear() === now.getFullYear() ? day : `${day} ${at.getFullYear()}`
}

const ThisScreen = (): React.JSX.Element => <span className="conn-tag">THIS SCREEN</span>

/**
 * CONNECTIONS (spec §9), from the approved docs/design/navigation/NavConnections.dc.html: the host first, tagged HOST,
 * its windows indented with the view each shows, then the LAN screens; the screen this is tagged THIS SCREEN (on the
 * PC, the window's own row: the server marks the socket it sends to, so each window knows its row).
 * The paired devices BCA remembers that are not connected now come last, dimmed ("paired · not connected now", their
 * last view and when they were last seen), as the mockup's PHONE row; on the PC each has FORGET.
 * Read-only: no screen sets another's view. NEW WINDOW and FORGET are the PC's alone.
 */
export function ConnectionsScreen({ onPair }: ConnectionsScreenProps): React.JSX.Element {
  const { local, connections, openWindow, forgetDevice } = useBca()
  const screens = connections?.screens ?? []
  const away = connections?.away ?? []
  // a PC window is named by its storage slot (WINDOW 1 is the main window), so a closed one leaves the others named;
  // a page on this PC that is no BCA window (a browser at 127.0.0.1) comes last, unnumbered
  const windows = screens.filter((s) => s.host).sort((a, b) => (a.slot ?? Infinity) - (b.slot ?? Infinity))
  /** why the last NEW WINDOW or FORGET did not go through; null once one did */
  const [actionError, setActionError] = useState<string | null>(null)
  const ask = (request: () => Promise<{ ok: boolean; error?: string }>, failed: string): void => {
    request().then(
      (ack) => setActionError(ack.ok ? null : (ack.error ?? failed)),
      (e: unknown) => setActionError(e instanceof Error ? e.message : failed)
    )
  }
  const newWindow = (): void => ask(openWindow, 'THE WINDOW DID NOT OPEN')
  const lan = screens.filter((s) => !s.host)
  // the paired devices away are named with the connected ones: a second phone is PHONE 2 whether here or away
  const count = (kind: ScreenKind): number => lan.filter((s) => s.kind === kind).length + away.filter((d) => d.kind === kind).length
  const seen = new Map<ScreenKind, number>()
  const lanName = (s: ScreenInfo | AwayDevice): string => {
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
      {actionError !== null && (
        <p className="conn-error red" role="alert">
          {actionError}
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
        {away.map((d) => {
          const name = lanName(d)
          return (
            <li key={d.id} className="conn-row conn-away" data-row="away">
              <Icon d={ICONS[d.kind]} dim />
              <div className="conn-main">
                <div className="conn-name-row">
                  <span className="conn-name">{name}</span>
                </div>
                <span className="conn-line">paired · not connected now · last seen {lastSeenText(d.lastSeen)}</span>
              </div>
              <span className="conn-view">{shows(d)}</span>
              {local && (
                <button type="button" className="conn-action conn-forget" aria-label={`FORGET ${name}`} onClick={() => ask(() => forgetDevice(d.id), 'THE DEVICE WAS NOT FORGOTTEN')}>
                  FORGET
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
