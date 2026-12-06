// LAN capture §1: the firewall monitor. No real PowerShell: every run goes through a fake `run`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FirewallFacts } from '../../src/main/firewall/judge'
import { createFirewallMonitor, type FirewallMonitor, type FirewallMonitorOptions } from '../../src/main/firewall/monitor'
import type { RunPowerShell } from '../../src/main/firewall/powershell'
import { fixScript, queryScript } from '../../src/main/firewall/scripts'

const EXE = 'C:\\Program Files\\BCA\\BCA.exe'
const TARGET = { ip: '192.168.1.20', port: 4787 }

const facts = (allowed: boolean, profile: FirewallFacts['profile'] = 'Private'): string =>
  JSON.stringify({
    profile,
    firewallOn: true,
    rules: allowed
      ? [{ action: 'Allow', enabled: true, direction: 'Inbound', profiles: [profile], program: EXE, protocol: 'TCP', localPorts: ['4787'], portsKnown: true }]
      : []
  })

type RunMock = ReturnType<typeof vi.fn<RunPowerShell>>

let monitor: FirewallMonitor | null
let onChange: ReturnType<typeof vi.fn<() => void>>

function make(run: RunMock, over: Partial<FirewallMonitorOptions> = {}): FirewallMonitor {
  monitor = createFirewallMonitor({ platform: 'win32', run, exe: EXE, target: () => TARGET, onChange, ...over })
  return monitor
}

beforeEach(() => {
  monitor = null
  onChange = vi.fn<() => void>()
})
afterEach(() => {
  monitor?.dispose()
  vi.useRealTimers()
})

describe('firewall monitor', () => {
  it('non-Windows: null and run never called', async () => {
    const run = vi.fn<RunPowerShell>(async () => ({ code: 0, stdout: facts(true) }))
    const m = make(run, { platform: 'linux' })
    await m.check()
    await m.fix()
    expect(m.status).toBeNull()
    expect(run).not.toHaveBeenCalled()
  })

  it('LAN off: null, no run', async () => {
    const run = vi.fn<RunPowerShell>(async () => ({ code: 0, stdout: facts(true) }))
    const m = make(run, { target: () => null })
    await m.check()
    expect(m.status).toBeNull()
    expect(run).not.toHaveBeenCalled()
  })

  it('facts → allowed', async () => {
    const run = vi.fn<RunPowerShell>(async () => ({ code: 0, stdout: facts(true) }))
    const m = make(run)
    await m.check()
    expect(m.status).toEqual({ state: 'allowed', profile: 'Private' })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledWith(queryScript(TARGET.ip, EXE, TARGET.port), { timeoutMs: 20_000 })
    // the same status again is no change
    await m.check()
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('a query that times out or prints junk → null, no throw', async () => {
    const results: (() => Promise<{ code: number; stdout: string }>)[] = [
      async () => ({ code: 0, stdout: facts(false) }),
      async () => Promise.reject(new Error('timed out')),
      async () => ({ code: 0, stdout: 'not json' }),
      async () => ({ code: 1, stdout: facts(true) })
    ]
    const run = vi.fn<RunPowerShell>(() => results.shift()!())
    const m = make(run, { queryTimeoutMs: 5 })
    await m.check()
    expect(m.status).toEqual({ state: 'blocked', profile: 'Private' })
    for (let i = 0; i < 3; i++) {
      await expect(m.check()).resolves.toBeUndefined()
      expect(m.status).toBeNull()
    }
    expect(run).toHaveBeenLastCalledWith(expect.any(String), { timeoutMs: 5 })
  })

  it('two check() at once run one query', async () => {
    let release!: () => void
    const run = vi.fn<RunPowerShell>(
      () =>
        new Promise((res) => {
          release = () => res({ code: 0, stdout: facts(true) })
        })
    )
    const m = make(run)
    const a = m.check()
    const b = m.check()
    await vi.waitFor(() => expect(run).toHaveBeenCalled())
    release()
    await Promise.all([a, b])
    expect(run).toHaveBeenCalledTimes(1)
    expect(m.status).toEqual({ state: 'allowed', profile: 'Private' })
  })

  it('fix: status fixing, runs fixScript elevated with the current profile, then re-checks', async () => {
    let fixed = false
    let releaseFix!: () => void
    const run = vi.fn<RunPowerShell>((_script, o) => {
      if (o.elevated)
        return new Promise((res) => {
          releaseFix = () => {
            fixed = true
            res({ code: 0, stdout: '' })
          }
        })
      return Promise.resolve({ code: 0, stdout: facts(fixed, 'Public') })
    })
    const m = make(run)
    await m.check()
    expect(m.status).toEqual({ state: 'blocked', profile: 'Public' })
    const done = m.fix()
    expect(m.status).toEqual({ state: 'fixing', profile: 'Public' })
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2))
    expect(run.mock.calls[1]![0]).toBe(fixScript(EXE, TARGET.port, 'Public'))
    expect(run.mock.calls[1]![1]).toMatchObject({ elevated: true })
    // a poll or LAN check while UAC is open does not end 'fixing'
    await m.check()
    expect(m.status).toEqual({ state: 'fixing', profile: 'Public' })
    releaseFix()
    await done
    expect(m.status).toEqual({ state: 'allowed', profile: 'Public' })
    expect(run.mock.calls.at(-1)![0]).toBe(queryScript(TARGET.ip, EXE, TARGET.port))
  })

  it('fix declined (code 1) → blocked, no error', async () => {
    const run = vi.fn<RunPowerShell>(async (_script, o) => (o.elevated ? { code: 1, stdout: '' } : { code: 0, stdout: facts(false) }))
    const m = make(run)
    await m.check()
    await expect(m.fix()).resolves.toBeUndefined()
    expect(m.status).toEqual({ state: 'blocked', profile: 'Private' })
    // an elevated run that throws (PowerShell missing) is no error either
    run.mockImplementation(async (_script, o) => {
      if (o.elevated) throw new Error('spawn powershell.exe ENOENT')
      return { code: 0, stdout: facts(false) }
    })
    await expect(m.fix()).resolves.toBeUndefined()
    expect(m.status).toEqual({ state: 'blocked', profile: 'Private' })
  })

  it('poll re-checks every 30 s while LAN is on and stops after dispose', async () => {
    vi.useFakeTimers()
    let target: { ip: string; port: number } | null = TARGET
    const run = vi.fn<RunPowerShell>(async () => ({ code: 0, stdout: facts(true) }))
    const m = make(run, { target: () => target })
    await m.check()
    expect(run).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(29_999)
    expect(run).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(run).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(run).toHaveBeenCalledTimes(3)
    // LAN off: the next poll finds no target, the status goes and the poll stops
    target = null
    await vi.advanceTimersByTimeAsync(30_000)
    expect(m.status).toBeNull()
    await vi.advanceTimersByTimeAsync(90_000)
    expect(run).toHaveBeenCalledTimes(3)
    // LAN on again: a check starts the poll again
    target = TARGET
    await m.check()
    expect(run).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(run).toHaveBeenCalledTimes(5)
    m.dispose()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(run).toHaveBeenCalledTimes(5)
    await m.check()
    expect(run).toHaveBeenCalledTimes(5)
  })
})
