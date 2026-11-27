// What the AI engines share: their dependencies, typed errors, the read deadline and key scrubbing.
import type { ReaderSettings } from '../../shared/protocol'
import type { SecretStore } from '../secrets'

/** No key (or no model) for the engine: the read goes to OCR. */
export class ReaderUnavailable extends Error {
  override name = 'ReaderUnavailable'
}
/** The provider declined the request (safety refusal). */
export class ReaderRefused extends Error {
  override name = 'ReaderRefused'
}
/** No answer within READ_TIMEOUT_MS. */
export class ReaderTimeout extends Error {
  override name = 'ReaderTimeout'
}
/** Anything else: network, HTTP status, an answer that does not match the schema. Never carries the key. */
export class ReaderFailed extends Error {
  override name = 'ReaderFailed'
}
/** The provider rejected the engine's setup in a way the owner can fix; the message is the banner text, never the key. */
export class ReaderMisconfigured extends Error {
  override name = 'ReaderMisconfigured'
}

/** every typed reader error, in no particular order */
export const READER_ERRORS = [ReaderUnavailable, ReaderRefused, ReaderTimeout, ReaderFailed, ReaderMisconfigured]

export const READ_TIMEOUT_MS = 20_000

/** The media type of an image the engines send: JPEG when fitForAi re-encoded the crop, else the captured PNG. */
export const imageMediaType = (image: Uint8Array): 'image/jpeg' | 'image/png' =>
  image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff ? 'image/jpeg' : 'image/png'

/** What an AI engine needs from the app; Task 5's orchestrator passes the secret store and live settings. */
export interface EngineDeps {
  secrets: Pick<SecretStore, 'get'>
  settings: () => ReaderSettings
  env?: NodeJS.ProcessEnv
}

/**
 * Runs `request` with an abort signal and a hard deadline: after READ_TIMEOUT_MS the request is aborted and
 * ReaderTimeout is thrown, even if the client ignores the signal.
 */
export function withDeadline<T>(request: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // settle first: an aborted request rejects at once and must not win the race
      reject(new ReaderTimeout(`NO ANSWER WITHIN ${READ_TIMEOUT_MS / 1000} S`))
      controller.abort()
    }, READ_TIMEOUT_MS)
  })
  return Promise.race([request(controller.signal), deadline]).finally(() => clearTimeout(timer))
}

const KEY_PATTERN = /\bsk-[A-Za-z0-9_-]{8,}/g

/** `text` with every given secret, and anything shaped like an API key, replaced. */
export function scrub(text: string, secrets: (string | null | undefined)[]): string {
  let out = text
  for (const s of secrets) if (s) out = out.split(s).join('[key]')
  return out.replace(KEY_PATTERN, '[key]')
}

/**
 * A typed reader error for anything a request threw. Reader errors pass through; `isTimeout` recognizes the
 * SDK's own timeout error. The original error is not kept as `cause`, so the key cannot leak through it.
 */
export function toReaderError(e: unknown, isTimeout: (e: unknown) => boolean, secrets: (string | null | undefined)[]): Error {
  if (READER_ERRORS.some((type) => e instanceof type)) return e as Error
  if (isTimeout(e)) return new ReaderTimeout(`NO ANSWER WITHIN ${READ_TIMEOUT_MS / 1000} S`)
  const message = e instanceof Error ? e.message : String(e)
  return new ReaderFailed(scrub(message, secrets))
}
