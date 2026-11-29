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

  it('accepts before the scan starts share it', async () => {
    const s = scan()
    s.accepted()
    await vi.advanceTimersByTimeAsync(100)
    s.accepted()
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS * 2)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('accepts during a quick read are serialized: at most one more read waits, and it starts after the first ends', async () => {
    const s = scan()
    s.accepted()
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS)
    expect(read).toHaveBeenCalledTimes(1)
    s.accepted()
    s.accepted()
    s.accepted()
    await vi.advanceTimersByTimeAsync(300)
    expect(read).toHaveBeenCalledTimes(1)
    // an OCR read ends quickly: the screen of the latest accept is still showing
    release[0]!()
    await flush()
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS)
    expect(read).toHaveBeenCalledTimes(2)
    release[1]!()
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS * 5)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('a scan that would start too long after its accept is dropped: the screen may show another offer by then', async () => {
    expect(AUTO_SCAN_MAX_AGE_MS).toBeGreaterThan(AUTO_SCAN_DELAY_MS)
    expect(AUTO_SCAN_MAX_AGE_MS).toBeLessThanOrEqual(2000)
    const s = scan()
    s.accepted()
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS)
    expect(read).toHaveBeenCalledTimes(1)
    // a second accept one second into an AI read that takes 5 s
    await vi.advanceTimersByTimeAsync(1000)
    s.accepted()
    await vi.advanceTimersByTimeAsync(4000)
    release[0]!()
    await flush()
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS * 5)
    expect(read).toHaveBeenCalledTimes(1)
    // the next accept scans as usual
    s.accepted()
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('a failed read frees the next scan', async () => {
    read.mockImplementationOnce(() => Promise.reject(new Error('boom')))
    const s = scan()
    s.accepted()
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS)
    await flush()
    s.accepted()
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('dispose cancels a scan that has not started', async () => {
    const s = scan()
    s.accepted()
    s.dispose()
    await vi.advanceTimersByTimeAsync(AUTO_SCAN_DELAY_MS * 2)
    expect(read).not.toHaveBeenCalled()
  })
})
