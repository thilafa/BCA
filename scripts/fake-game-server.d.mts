export interface TriggerableAction {
  action_name: string
  category: string
  holdable: boolean
}
export interface FakeGame {
  readonly port: number
  /** number of open TelemetryStream calls */
  readonly streams: number
  /** sends this frame object (snake_case, as encodeFrame takes) to every open stream */
  push(frame: Record<string, unknown>): void
  /** sends raw bytes as one stream message */
  pushRaw(bytes: Uint8Array): void
  /** ends every open stream, as the game does when it closes */
  endStreams(): void
  /** action names received, in order */
  readonly triggered: { action: string; holdMs: number | null }[]
  /** the authorization metadata of every call, in order (null when a call sent none) */
  readonly authorizations: (string | null)[]
  /** a new passphrase, as Regenerate in the game: open streams end with UNAUTHENTICATED */
  regenerate(passphrase: string | null): void
  /** the status `action` answers from now on (default OK for a listed action, UNKNOWN_ACTION otherwise); `noActionRpcs: true` makes both action RPCs answer UNIMPLEMENTED */
  setReply(action: string, status: number): void
  /** ends the streams and resolves once the port is released */
  stop(): Promise<void>
}
export interface FakeGameOptions {
  port?: number
  /** the passphrase the game takes; default FAKE_PASSPHRASE; null = the game has none yet (UNAVAILABLE) */
  passphrase?: string | null
  /** leaves the action RPCs out, so they answer UNIMPLEMENTED */
  noActionRpcs?: boolean
  actions?: TriggerableAction[]
}
/** the passphrase a fake game takes unless told otherwise */
export const FAKE_PASSPHRASE: string
export function startFakeGame(opts?: FakeGameOptions): Promise<FakeGame>
/** Recorder lines ({"t": ms, "b": base64}) as frames; lines that do not parse are skipped. */
export function readReplay(text: string): { at: number; bytes: Buffer }[]
