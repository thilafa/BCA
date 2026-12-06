import type { LogStatus, ReadQueueStatus, UpdateStatus } from '@shared/protocol'
import { Tip } from '../help/Tip'
import { FullscreenButton } from './FullscreenButton'
import { UpdateChip } from './UpdateChip'
import { useReadQueueLine } from './useReadQueueLine'

export type ScreenId = 'manifest' | 'route' | 'hold' | 'settings' | 'calibrate' | 'calibrate-freight' | 'holo-calibrate'

const TABS: { id: ScreenId; label: string }[] = [
  { id: 'manifest', label: 'MANIFEST' },
  { id: 'route', label: 'ROUTE' },
  { id: 'hold', label: 'HOLD' },
  { id: 'settings', label: 'SETTINGS' }
]

export interface TopBandProps {
  active: ScreenId
  log: LogStatus | null | undefined
  ship: string | null
  connected?: boolean
  /** "STATE NOT SAVED: ..." while state is not being saved */
  stateError?: string | null
  /** startup problems, e.g. the saved state was reset */
  warnings?: string[]
  onSelect?: (screen: ScreenId) => void
  /** the ship chip (NO SHIP or the ship's name): opens Settings at the SHIP section */
  onShip?: () => void
  /** SCAN: read the contract screen now */
  onScan?: () => void
  scanning?: boolean
  /** cargo is aboard off the grid */
  offGrid?: boolean
  /** auto-update progress; a chip appears while one downloads, is ready or cannot be checked */
  update?: UpdateStatus | null
  /** "?": opens the GETTING STARTED guide */
  onGuide?: () => void
  /** what the PC's reader is doing: one status chip while it is not idle (spec §3) */
  readQueue?: ReadQueueStatus | null
}

export function TopBand({ active, log, ship, connected = true, stateError = null, warnings = [], onSelect, onShip, onScan, scanning = false, offGrid = false, update = null, onGuide, readQueue = null }: TopBandProps): React.JSX.Element {
  const logOk = log?.connected === true
  const logText = `LOG${!logOk && log?.error ? ` · ${log.error}` : ''}`
  const queueLine = useReadQueueLine(readQueue)
  // reading is plain; a refused press or a failed capture asks for attention
  const queueNotice = queueLine !== null && !/^(CAPTURED · )?READING /.test(queueLine)
  return (
    <header className="top-band">
      <div className="wordmark" role="img" aria-label="BCA">
        BCA
      </div>
      <nav className="tabs" aria-label="Screens">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className="tab touch-target"
            aria-current={t.id === active ? 'page' : undefined}
            onClick={() => onSelect?.(t.id)}
          >
            {/* the label reserves its bold width (theme.css .tab-label): selecting a tab moves none */}
            <span className="tab-label" data-label={t.label}>
              <span className="tab-text">{t.label}</span>
            </span>
          </button>
        ))}
      </nav>
      <Tip help="top.scan" button>
        <button type="button" className="scan-btn touch-target primary" disabled={scanning || !connected} onClick={() => onScan?.()}>
          {scanning ? 'READING…' : 'SCAN'}
        </button>
      </Tip>
      <FullscreenButton />
      <Tip help="top.guide" button>
        <button type="button" className="guide-btn touch-target" aria-label="Getting started" onClick={() => onGuide?.()}>
          ?
        </button>
      </Tip>
      <div className="chips" role="group" aria-label="Status">
        {!connected && (
          <span className="chip bad" role="status">
            <i className="dot" /> CONNECTION LOST
          </span>
        )}
        {stateError && (
          <span className="chip bad" data-testid="state-chip">
            <i className="dot" /> {stateError}
          </span>
        )}
        {queueLine !== null && (
          <span className={`chip${queueNotice ? ' amber' : ''}`} role="status" aria-label="Read queue" data-testid="read-queue-chip">
            {queueLine}
          </span>
        )}
        {update && <UpdateChip update={update} />}
        {offGrid && (
          <span className="chip bad" data-testid="offgrid-chip">
            OFF-GRID
          </span>
        )}
        {warnings.map((w) => (
          <span key={w} className="chip amber">
            {w}
          </span>
        ))}
        <span className={`chip chip-log ${logOk ? 'ok' : 'bad'}`} data-testid="log-chip" title={logText}>
          <i className="dot" /> <span className="ellipsis">{logText}</span>
        </span>
        {/* the name ellipsizes when the band is short of room; the full name is its title */}
        <button
          type="button"
          className={`chip chip-ship touch-target ${ship ? '' : 'bad'}`}
          data-testid="ship-chip"
          aria-label={ship ? `Ship ${ship} · change in Settings` : 'No ship · choose one in Settings'}
          title={ship ?? 'NO SHIP'}
          onClick={() => onShip?.()}
        >
          <span className="ellipsis">{ship ?? 'NO SHIP'}</span>
        </button>
      </div>
    </header>
  )
}
