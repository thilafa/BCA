// The PowerShell seam: execFile is mocked, no process is started.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Callback = (error: (Error & { code?: unknown; killed?: boolean }) | null, stdout: Buffer) => void
const execFile = vi.hoisted(() => vi.fn<(file: string, args: string[], opts: Record<string, unknown>, cb: Callback) => void>())
vi.mock('node:child_process', () => ({ execFile }))

const { elevatedScript, runPowerShell } = await import('../../src/main/firewall/powershell')
const { encodeCommand } = await import('../../src/main/firewall/scripts')

const decode = (b64: string): string => Buffer.from(b64, 'base64').toString('utf16le')
const failure = (props: { code?: unknown; killed?: boolean }): Error => Object.assign(new Error('failed'), props)

beforeEach(() => {
  execFile.mockReset()
})

describe('runPowerShell', () => {
  it('runs the script encoded, hidden, with the timeout, and decodes stdout as UTF-8', async () => {
    execFile.mockImplementation((_f, _a, _o, cb) => cb(null, Buffer.from('{"a":"ã"}', 'utf8')))
    expect(await runPowerShell('Write-Output 1', { timeoutMs: 20_000 })).toEqual({ code: 0, stdout: '{"a":"ã"}' })
    const [file, args, opts] = execFile.mock.calls[0]!
    expect(file.toLowerCase()).toMatch(/windowspowershell\\v1\.0\\powershell\.exe$/)
    expect(args).toEqual(['-NoProfile', '-NonInteractive', '-EncodedCommand', encodeCommand('Write-Output 1')])
    expect(opts).toMatchObject({ timeout: 20_000, windowsHide: true })
  })

  it('a non-zero exit is a code; a timeout or a missing PowerShell rejects', async () => {
    execFile.mockImplementationOnce((_f, _a, _o, cb) => cb(failure({ code: 1, killed: false }) as never, Buffer.from('')))
    expect(await runPowerShell('x', { timeoutMs: 5 })).toEqual({ code: 1, stdout: '' })
    execFile.mockImplementationOnce((_f, _a, _o, cb) => cb(failure({ code: null, killed: true }) as never, Buffer.from('')))
    await expect(runPowerShell('x', { timeoutMs: 5 })).rejects.toThrow()
    execFile.mockImplementationOnce((_f, _a, _o, cb) => cb(failure({ code: 'ENOENT' }) as never, Buffer.from('')))
    await expect(runPowerShell('x', { timeoutMs: 5 })).rejects.toThrow()
  })

  it('elevated: an outer script starts the inner one with RunAs, waits, and exits with its code', async () => {
    execFile.mockImplementation((_f, _a, _o, cb) => cb(null, Buffer.from('')))
    await runPowerShell('Inner-Fix', { timeoutMs: 1000, elevated: true })
    const outer = decode(execFile.mock.calls[0]![1][3]!)
    expect(outer).toBe(elevatedScript('Inner-Fix'))
    expect(outer).toContain('-Verb RunAs -Wait -PassThru -WindowStyle Hidden')
    expect(outer).toContain(`'-NoProfile','-NonInteractive','-EncodedCommand','${encodeCommand('Inner-Fix')}'`)
    expect(outer).toContain('exit $p.ExitCode')
    // a declined UAC prompt throws in Start-Process: exit 1
    expect(outer).toMatch(/catch \{\s+exit 1/)
  })
})
