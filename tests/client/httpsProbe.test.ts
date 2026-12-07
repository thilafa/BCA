import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PROBE_EVERY_MS, probeHttps, useHttpsUpgrade } from '../../src/client/httpsProbe'

const ok = (): Promise<Response> => Promise.resolve(new Response(null, { status: 204 }))

describe('probeHttps', () => {
  it('fetches the probe over https with no-cors and no-store', async () => {
    const f = vi.fn(ok)
    expect(await probeHttps('192.168.1.20:4787', f as unknown as typeof fetch)).toBe(true)
    expect((f.mock.calls as unknown as [string, RequestInit][])[0][0]).toBe('https://192.168.1.20:4787/https-probe')
    expect((f.mock.calls as unknown as [string, RequestInit][])[0][1]).toMatchObject({ mode: 'no-cors', cache: 'no-store' })
  })
  it('is false when the fetch fails or times out', async () => {
    expect(await probeHttps('h:1', (() => Promise.reject(new TypeError('x'))) as unknown as typeof fetch)).toBe(false)
    const hang = ((_u: string, init: RequestInit) => new Promise((_r, rej) => init.signal?.addEventListener('abort', () => rej(new Error('abort'))))) as unknown as typeof fetch
    expect(await probeHttps('h:1', hang, 5)).toBe(false)
  })
})

describe('useHttpsUpgrade', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('probe success replaces with the same path and query on https', async () => {
    window.history.replaceState(null, '', '/route?x=1')
    const go = vi.fn()
    renderHook(() => useHttpsUpgrade({ local: false, httpsOn: true, fetchImpl: vi.fn(ok) as unknown as typeof fetch, go }))
    await vi.advanceTimersByTimeAsync(0)
    expect(go).toHaveBeenCalledWith(`https://${window.location.host}/route?x=1`)
  })

  it('probe failure or timeout does nothing and tries again after 60 s', async () => {
    const go = vi.fn()
    const f = vi.fn().mockRejectedValueOnce(new TypeError('x')).mockImplementation(ok)
    renderHook(() => useHttpsUpgrade({ local: false, httpsOn: true, fetchImpl: f as unknown as typeof fetch, go }))
    await vi.advanceTimersByTimeAsync(0)
    expect(f).toHaveBeenCalledTimes(1)
    expect(go).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(PROBE_EVERY_MS)
    expect(f).toHaveBeenCalledTimes(2)
    expect(go).toHaveBeenCalledTimes(1)
  })

  it('no probe on the PC, over https, or with HTTPS off', async () => {
    const f = vi.fn(ok) as unknown as typeof fetch
    renderHook(() => useHttpsUpgrade({ local: true, httpsOn: true, fetchImpl: f, go: vi.fn() }))
    renderHook(() => useHttpsUpgrade({ local: false, httpsOn: false, fetchImpl: f, go: vi.fn() }))
    vi.stubGlobal('location', { protocol: 'https:', host: 'h:1', pathname: '/', search: '' })
    renderHook(() => useHttpsUpgrade({ local: false, httpsOn: true, fetchImpl: f, go: vi.fn() }))
    vi.unstubAllGlobals()
    await vi.advanceTimersByTimeAsync(PROBE_EVERY_MS * 2)
    expect(f).not.toHaveBeenCalled()
  })
})
