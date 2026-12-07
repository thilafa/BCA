import { READ_QUEUE_FULL, type ReadQueueStatus } from '@shared/protocol'

/** how long the CAPTURED prefix stays after a capture */
export const CAPTURED_NOTICE_MS = 2000
/** how long READ QUEUE FULL and a failed capture's text stay */
export const QUEUE_NOTICE_MS = 4000

/** `at` (ISO) is within `ms` of now; either way, so a device whose clock is a little off still shows it */
const within = (at: string | null, ms: number, nowMs: number): boolean => at !== null && Math.abs(nowMs - Date.parse(at)) < ms

/**
 * The PC reader's one-line status (spec §3), for the BCA menu's chips and the overlay bar. idle → null; full within 4 s →
 * READ QUEUE FULL; failed within 4 s → the failure's text; reading → `CAPTURED · READING 1/3` (CAPTURED for 2 s after
 * a capture).
 */
export function readQueueLine(q: ReadQueueStatus | null, nowMs: number): string | null {
  if (!q) return null
  if (within(q.fullAt, QUEUE_NOTICE_MS, nowMs)) return READ_QUEUE_FULL
  if (q.failed && within(q.failed.at, QUEUE_NOTICE_MS, nowMs)) return q.failed.error
  if (q.reading) return `${within(q.capturedAt, CAPTURED_NOTICE_MS, nowMs) ? 'CAPTURED · ' : ''}READING 1/${1 + q.waiting}`
  return null
}

/** reading is plain; a refused press (READ QUEUE FULL) or a failed capture asks for attention */
export function isReadQueueNotice(line: string | null | undefined): boolean {
  return line != null && !/^(CAPTURED · )?READING /.test(line)
}

/** the line `READING 1/3` (CAPTURED prefix or not) in words, `Reading 1 of 3`, for the BCA key; null for anything else */
export function readingDescription(line: string | null | undefined): string | null {
  const m = /^(?:CAPTURED · )?READING 1\/(\d+)$/.exec(line ?? '')
  return m ? `Reading 1 of ${m[1]}` : null
}
