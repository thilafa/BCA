import type { FlightStatus } from '@shared/telemetry'

/** The telemetry state as Settings › FLIGHT and the TLM chip say it. */
export function telemetryStateText(t: FlightStatus): string {
  const port = t.port === null ? '' : ` · PORT ${t.port}`
  switch (t.state) {
    case 'off':
      return 'OFF'
    case 'waiting':
      return `WAITING FOR THE GAME${port}`
    case 'connected':
      return `CONNECTED${port}`
    case 'schema-mismatch':
      return `CONNECTED · GAME DATA CHANGED: ${t.changed.join(', ').toUpperCase()} · THOSE READINGS ARE OFF`
    case 'error':
      return `${t.error ?? 'ERROR'}${port}`
  }
}
