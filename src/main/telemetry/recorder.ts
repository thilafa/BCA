import { appendFileSync, readFileSync } from 'node:fs'

/**
 * Development recorder: one JSON line per stream message, {"t": <ms since the first one>, "b": "<base64>"}.
 * scripts/fake-game-server.mjs --replay reads the same format. A write error stops the recording and never reaches the reader.
 */
export function createRecorder(file: string): { write(bytes: Uint8Array): void; close(): void } {
  let first: number | null = null
  let open = true
  return {
    write(bytes) {
      if (!open) return
      const now = Date.now()
      first ??= now
      try {
        appendFileSync(file, `${JSON.stringify({ t: now - first, b: Buffer.from(bytes).toString('base64') })}\n`)
      } catch {
        open = false
      }
    },
    close() {
      open = false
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
