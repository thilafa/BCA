import { GAME_HAS_NO_PASSPHRASE, NO_PASSPHRASE, WRONG_PASSPHRASE, type FlightStatus } from '@shared/telemetry'

const OPTIONS = 'OPTIONS › COMMS, FOIP, VR & HEAD TRACKING'
/** what to do about a passphrase error, after the error itself */
const PASSPHRASE_HINT: Record<string, string> = {
  [NO_PASSPHRASE]: `TURN ON GAME TELEMETRY IN THE GAME (${OPTIONS}) OR PASTE ITS PASSPHRASE IN SETTINGS › FLIGHT`,
  [WRONG_PASSPHRASE]: `COPY THE GAME TELEMETRY PASSPHRASE AGAIN IN THE GAME (${OPTIONS})`,
  [GAME_HAS_NO_PASSPHRASE]: `SET GAME TELEMETRY TO YES IN THE GAME (${OPTIONS})`
}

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
    case 'error': {
      const hint = t.error === null ? undefined : PASSPHRASE_HINT[t.error]
      return `${t.error ?? 'ERROR'}${port}${hint ? ` · ${hint}` : ''}`
    }
  }
}
