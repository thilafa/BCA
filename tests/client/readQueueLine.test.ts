import { describe, expect, it } from 'vitest'
import type { ReadQueueStatus } from '@shared/protocol'
import { READ_QUEUE_FULL } from '@shared/protocol'
import { readQueueLine } from '../../src/client/components/readQueueLine'

const NOW = Date.parse('2026-12-06T12:00:10.000Z')
const ago = (ms: number): string => new Date(NOW - ms).toISOString()
const idle: ReadQueueStatus = { reading: false, waiting: 0, capturedAt: null, fullAt: null, failed: null }
const q = (over: Partial<ReadQueueStatus>): ReadQueueStatus => ({ ...idle, ...over })

describe('readQueueLine', () => {
  it.each<[string, ReadQueueStatus | null, string | null]>([
    ['no status yet', null, null],
    ['idle', idle, null],
    ['just captured, two more waiting', q({ reading: true, waiting: 2, capturedAt: ago(500) }), 'CAPTURED · READING 1/3'],
    ['reading alone, the capture older than 2 s', q({ reading: true, waiting: 0, capturedAt: ago(2500) }), 'READING 1/1'],
    ['a press refused for a full queue', q({ reading: true, waiting: 10, capturedAt: ago(3000), fullAt: ago(1000) }), READ_QUEUE_FULL],
    ['a capture that failed', q({ failed: { error: 'STAR CITIZEN WINDOW NOT FOUND', at: ago(1000) } }), 'STAR CITIZEN WINDOW NOT FOUND'],
    ['a full notice older than 4 s, still reading', q({ reading: true, waiting: 1, capturedAt: ago(6000), fullAt: ago(5000) }), 'READING 1/2'],
    ['a full notice older than 4 s, idle', q({ fullAt: ago(5000) }), null],
    ['a failure older than 4 s, idle', q({ failed: { error: 'SET THE GAME TO BORDERLESS WINDOWED', at: ago(4500) } }), null]
  ])('%s', (_name, status, line) => {
    expect(readQueueLine(status, NOW)).toBe(line)
  })
})
