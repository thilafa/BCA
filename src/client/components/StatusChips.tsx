import type { LogStatus, ReadQueueStatus, UpdateStatus } from '@shared/protocol'
import type { FlightStatus } from '@shared/telemetry'
import { telemetryStateText } from '../flight/statusText'
import { isReadQueueNotice } from './readQueueLine'
import { useReadQueueLine } from './useReadQueueLine'

export { isReadQueueNotice }

/** what the status chips show; the top band and the BCA menu read the same snapshot */
export interface StatusSnapshot {
  log: LogStatus | null | undefined
  ship: string | null
  connected: boolean
  /** "STATE NOT SAVED: ..." while state is not being saved */
  stateError: string | null
  /** startup problems, e.g. the saved state was reset */
  warnings: string[]
  /** cargo is aboard off the grid */
  offGrid: boolean
  /** auto-update progress; a chip appears while one is ready */
  update: UpdateStatus | null
  /** the game telemetry connection: a chip while GAME TELEMETRY is on (null or OFF: no chip) */
  telemetry: FlightStatus | null
  /**
   * the PC reader's queue as the PC sent it; its chip works out the line (useReadQueueLine) and ticks by itself, so the
   * shell does not re-render every second. A chip while it is not idle; absent or null: no chip
   */
  readQueue?: ReadQueueStatus | null
}

/** the TLM chip: green when connected, amber while waiting for the game, red on an error or changed game data */
const TLM_CLASS: Record<FlightStatus['state'], string> = { off: '', waiting: 'amber', connected: 'ok', 'schema-mismatch': 'bad', error: 'bad' }

export function ConnectionChip({ connected }: { connected: boolean }): React.JSX.Element | null {
  if (connected) return null
  return (
    <span className="chip bad" role="status">
      <i className="dot" /> CONNECTION LOST
    </span>
  )
}

export function StateChip({ stateError }: { stateError: string | null }): React.JSX.Element | null {
  if (!stateError) return null
  return (
    <span className="chip bad" data-testid="state-chip">
      <i className="dot" /> {stateError}
    </span>
  )
}

export function OffGridChip({ offGrid }: { offGrid: boolean }): React.JSX.Element | null {
  if (!offGrid) return null
  return (
    <span className="chip bad" data-testid="offgrid-chip">
      OFF-GRID
    </span>
  )
}

export function WarningChips({ warnings }: { warnings: string[] }): React.JSX.Element {
  return (
    <>
      {warnings.map((w) => (
        <span key={w} className="chip amber">
          {w}
        </span>
      ))}
    </>
  )
}

export function LogChip({ log }: { log: LogStatus | null | undefined }): React.JSX.Element {
  const logOk = log?.connected === true
  const logText = `LOG${!logOk && log?.error ? ` · ${log.error}` : ''}`
  return (
    <span className={`chip chip-log ${logOk ? 'ok' : 'bad'}`} data-testid="log-chip" title={logText}>
      <i className="dot" /> <span className="ellipsis">{logText}</span>
    </span>
  )
}

/** the telemetry chip, only while GAME TELEMETRY is on; `label` is TLM in the top band, TELEMETRY in the menu */
export function TelemetryChip({ telemetry, label = 'TLM' }: { telemetry: FlightStatus | null; label?: string }): React.JSX.Element | null {
  if (!telemetry || telemetry.state === 'off') return null
  return (
    <span className={`chip chip-tlm ${TLM_CLASS[telemetry.state]}`} data-testid="tlm-chip" title={`${label} · ${telemetryStateText(telemetry)}`}>
      <i className="dot" /> {label}
    </span>
  )
}

/** the ship chip (NO SHIP or the ship's name): opens Settings at the SHIP section */
export function ShipChip({ ship, onShip }: { ship: string | null; onShip?: () => void }): React.JSX.Element {
  // the name ellipsizes when short of room; the full name is its title
  return (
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
  )
}

/**
 * the read queue chip (spec §3): READING 1/3 while reads wait, amber for READ QUEUE FULL or a failed capture. It reads
 * the line itself, re-read every second while one shows, so only the chip re-renders for its timed notices
 */
export function ReadQueueChip({ queue }: { queue: ReadQueueStatus | null | undefined }): React.JSX.Element | null {
  const line = useReadQueueLine(queue)
  if (line == null) return null
  return (
    <span className={`chip${isReadQueueNotice(line) ? ' amber' : ''}`} role="status" aria-label="Read queue" data-testid="read-queue-chip">
      {line}
    </span>
  )
}
