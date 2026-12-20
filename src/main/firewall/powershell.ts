import { execFile } from 'node:child_process'
import { win32 } from 'node:path'
import { encodeCommand } from './scripts'

/**
 * Runs a Windows PowerShell script and resolves with its exit code and stdout (UTF-8). Rejects when PowerShell cannot
 * start, or when it runs past `timeoutMs` (it is then killed). `elevated`: the script runs as administrator through
 * Windows' UAC prompt; a declined prompt resolves with a non-zero code.
 */
export type RunPowerShell = (script: string, opts: { timeoutMs: number; elevated?: boolean }) => Promise<{ code: number; stdout: string }>

/** Windows PowerShell 5.1 by its full path, so no other powershell.exe on PATH is picked up. */
const POWERSHELL = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

/**
 * The non-elevated outer script of an elevated run: starts PowerShell again with `RunAs` (the UAC prompt), waits for it
 * and exits with its exit code. A declined prompt makes Start-Process throw, which exits with 1.
 */
export function elevatedScript(script: string): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    'try {',
    `  $p = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${encodeCommand(script)}'`,
    '  exit $p.ExitCode',
    '} catch {',
    '  exit 1',
    '}'
  ].join('\n')
}

export const runPowerShell: RunPowerShell = (script, opts) =>
  new Promise((resolve, reject) => {
    const body = opts.elevated ? elevatedScript(script) : script
    execFile(
      POWERSHELL,
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodeCommand(body)],
      { timeout: opts.timeoutMs, windowsHide: true, encoding: 'buffer', maxBuffer: 8 * 1024 * 1024 },
      (error, stdout) => {
        const out = Buffer.isBuffer(stdout) ? stdout.toString('utf8') : String(stdout)
        if (!error) return resolve({ code: 0, stdout: out })
        // a non-zero exit is an answer; a missing PowerShell, a kill on timeout or a full buffer is not
        const code = (error as NodeJS.ErrnoException & { code?: unknown }).code
        if (typeof code === 'number' && !error.killed) return resolve({ code, stdout: out })
        reject(error)
      }
    )
  })
