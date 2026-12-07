// Auto-scan on contract accept (spec 2026-11-29 §3.1): when, and how often, an accept reads the contract screen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AUTO_SCAN_DELAY_MS, AUTO_SCAN_MAX_AGE_MS, createAutoScan } from '../../src/main/capture/autoScan'

let enabled = true
let hasCrop = true
let release: (() => void)[] = []
const read = vi.fn(() => new Promise<void>((r) => release.push(r)))
const scan = () => createAutoScan({ enabled: () => enabled, hasCrop: () => hasCrop, read })
/** lets the read's promise settle */
const flush = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => {
  vi.useFakeTimers()
  enabled = true
  hasCrop = true
  release = []
  read.mockClear()
})
afterEach(() => vi.useRealTimers())

describe('auto-scan', () => {
  it('reads about 400 ms after the accept, so the game finishes drawing', async () => {
    expect(AUTO_SCAN_DELAY_MS).toBe(400)
    const s = scan()
    s.accepted()
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS - 1)
    expect(read).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('with no contract crop it does not read (silently)', async () => {
    hasCrop = false
    const s = scan()
    s.accepted()
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS * 2)
    expect(read).not.toHaveBeenCalled()
  })

  it('switched off it does not read', async () => {
    enabled = false
    const s = scan()
    s.accepted()
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS * 2)
    expect(read).not.toHaveBeenCalled()
  })

  it('three accepts in 200 ms schedule three reads, each ~400 ms after its own accept', async () => {
    const s = scan()
    s.accepted()
    await vi.advanceTimersByTimeAsync(100)
    s.accepted()
    await vi.advanceTimersByTimeAsync(100)
    s.accepted()
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS - 200 - 1)
    expect(read).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(read).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(100)
    expect(read).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(100)
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('an accept during a read is not held back by it', async () => {
    const s = scan()
    s.accepted()
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS)
    expect(read).toHaveBeenCalledTimes(1)
    s.accepted()
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('a timer that fires later than AUTO_SCAN_MAX_AGE_MS after its accept is dropped: the screen may show another offer', async () => {
    expect(AUTO_SCAN_MAX_AGE_MS).toBeGreaterThan(AUTO_SCAN_DELAY_MS)
    expect(AUTO_SCAN_MAX_AGE_MS).toBeLessThanOrEqual(2000)
    const s = scan()
    s.accepted()
    // a stalled event loop: the clock jumps before the timer can fire
    vi.setSystemTime(Date.now() + AUTO_SCAN_MAX_AGE_MS + 1)
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS)
    expect(read).not.toHaveBeenCalled()
    // the next accept scans as usual
    s.accepted()
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('a failed read does not stop the next scan', async () => {
    read.mockImplementationOnce(() => Promise.reject(new Error('boom')))
    const s = scan()
    s.accepted()
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS)
    await flush()
    s.accepted()
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('dispose cancels every pending scan', async () => {
    const s = scan()
    s.accepted()
    s.accepted()
    s.accepted()
    s.dispose()
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS * 2)
    expect(read).not.toHaveBeenCalled()
  })
})
