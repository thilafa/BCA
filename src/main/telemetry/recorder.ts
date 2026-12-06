import { createWriteStream, readFileSync, type WriteStream } from 'node:fs'
import { messageType } from '@core/telemetry/schema'
import { stripField } from '@core/telemetry/stripField'

/** The player's aUEC balance never reaches a recording: recordings become fixtures and get shared. */
const PRIVATE_FIELD = ['actor', 'state', 'uec_balance'] as const

/** The frame without its private field, or null when the bytes do not decode as a frame (then nothing is written). */
function scrubbed(bytes: Uint8Array): Uint8Array | null {
  const type = messageType('TelemetryStreamResponse')
  try {
    type.decode(bytes)
    return stripField(bytes, type, PRIVATE_FIELD)
  } catch {
    return null
  }
}

/**
 * Development recorder: one JSON line per stream message, {"t": <ms since the first one>, "b": "<base64>"}, with the
 * aUEC balance removed (the rest kept byte for byte); a message that does not decode as a frame is not written.
 * scripts/fake-game-server.mjs --replay reads the same format. Lines go through one buffered stream, so a frame never
 * waits for the disk. A write error stops the recording and never reaches the reader.
 */
export function createRecorder(file: string): { write(bytes: Uint8Array): void; close(): Promise<void> } {
  let first: number | null = null
  let accepting = true
  let stream: WriteStream | null = null
  let ended: Promise<void> | null = null

  const open = (): WriteStream => {
    const s = createWriteStream(file, { flags: 'a' })
    s.on('error', () => {
      accepting = false
    })
    return s
  }

  return {
    write(bytes) {
      if (!accepting) return
      const clean = scrubbed(bytes)
      if (!clean) return
      const now = Date.now()
      first ??= now
      stream ??= open()
      stream.write(`${JSON.stringify({ t: now - first, b: Buffer.from(clean).toString('base64') })}\n`)
    },
    close() {
      accepting = false
      if (!stream) return Promise.resolve()
      const s = stream
      ended ??= new Promise<void>((resolve) => {
        if (s.destroyed) return resolve()
        s.once('finish', () => resolve())
        s.once('error', () => resolve())
        s.end()
      })
      return ended
    }
  }
}

/** The frames of a recorder file in order; lines that do not parse are skipped. */
export function readRecording(file: string): { t: number; b: Uint8Array }[] {
  const frames: { t: number; b: Uint8Array }[] = []
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    try {
      const { t, b } = JSON.parse(line) as { t?: unknown; b?: unknown }
      if (typeof t === 'number' && typeof b === 'string') frames.push({ t, b: new Uint8Array(Buffer.from(b, 'base64')) })
    } catch {
      // not a frame line
    }
  }
  return frames
}
