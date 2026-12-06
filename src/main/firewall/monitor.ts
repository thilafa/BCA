import type { FirewallStatus } from '../../shared/protocol'
import { judgeFirewall, parseFacts } from './judge'
import type { RunPowerShell } from './powershell'
import { fixScript, queryScript } from './scripts'

export interface FirewallMonitorOptions {
  platform: NodeJS.Platform
  run: RunPowerShell
  /** process.execPath */
  exe: string
  /** from server.lanUrl(); null = LAN off or loopback-only */
  target: () => { ip: string; port: number } | null
  /** server.broadcastStatus */
  onChange: () => void
  /** the poll while blocked, fixing or unknown; default 30_000 */
  pollMs?: number
  /** the poll once allowed (LCC-R26); default 300_000 */
  allowedPollMs?: number
  /** default 20_000 */
  queryTimeoutMs?: number
}

export interface FirewallMonitor {
  /** null = unknown → the row is hidden */
  readonly status: FirewallStatus | null
  /** never rejects; overlapping calls share one run */
  check(): Promise<void>
  /** never rejects; 'fixing' until done, then check() */
  fix(): Promise<void>
  dispose(): void
}

/** How long the elevated FIX may take, UAC prompt included, before it is given up. */
const FIX_TIMEOUT_MS = 5 * 60_000

type Target = { ip: string; port: number }
const sameTarget = (a: Target | null, b: Target | null): boolean => a?.ip === b?.ip && a?.port === b?.port

/**
 * Watches whether Windows Firewall lets tablets reach the LAN port (spec §1): a read-only query when asked and on a slow
 * poll while LAN is on, and the elevated FIX. Every failure leaves the status unknown (null); nothing here throws.
 */
export function createFirewallMonitor(opts: FirewallMonitorOptions): FirewallMonitor {
  const pollMs = opts.pollMs ?? 30_000
  const allowedPollMs = opts.allowedPollMs ?? 300_000
  const queryTimeoutMs = opts.queryTimeoutMs ?? 20_000
  const enabled = opts.platform === 'win32'
  let status: FirewallStatus | null = null
  let fixing = false
  let disposed = false
  let running: Promise<void> | null = null
  let timer: ReturnType<typeof setTimeout> | null = null

  const set = (next: FirewallStatus | null): void => {
    if (next?.state === status?.state && next?.profile === status?.profile) return
    status = next
    opts.onChange()
  }

  const target = (): Target | null => {
    try {
      return opts.target()
    } catch {
      return null
    }
  }

  /**
   * The poll runs only while there is something to watch, timed from the last check: every 30 s while the status is
   * blocked, fixing or unknown, every 5 min once allowed (LCC-R26: the query is a ~5 s PowerShell run)
   */
  const schedulePoll = (on: boolean): void => {
    if (timer) clearTimeout(timer)
    timer = null
    if (!on || disposed) return
    timer = setTimeout(() => void check(), status?.state === 'allowed' ? allowedPollMs : pollMs)
    timer.unref?.()
  }

  const query = async (t: Target): Promise<FirewallStatus | null> => {
    try {
      const res = await opts.run(queryScript(t.ip, opts.exe, t.port), { timeoutMs: queryTimeoutMs })
      if (res.code !== 0) return null
      const facts = parseFacts(res.stdout)
      return facts ? { state: judgeFirewall(facts, opts.exe, t.port), profile: facts.profile } : null
    } catch {
      return null
    }
  }

  const runCheck = async (): Promise<void> => {
    let t = target()
    let next: FirewallStatus | null = null
    // a LAN change during the query (another port or address) asks again for the new one
    for (let tries = 0; t && tries < 3; tries++) {
      next = await query(t)
      const now = target()
      if (sameTarget(now, t)) break
      t = now
      next = null
    }
    if (disposed) return
    if (!fixing) set(t ? next : null)
    schedulePoll(t !== null)
  }

  function check(): Promise<void> {
    if (!enabled || disposed) return Promise.resolve()
    running ??= runCheck()
      .catch(() => {})
      .finally(() => {
        running = null
      })
    return running
  }

  async function fix(): Promise<void> {
    if (!enabled || disposed || fixing) return
    const t = target()
    const profile = status?.profile
    if (!t || !profile) return
    fixing = true
    set({ state: 'fixing', profile })
    try {
      // a declined UAC prompt (code ≠ 0) or a failed run is no error: the re-check says what is true now
      await opts.run(fixScript(opts.exe, t.port, profile), { timeoutMs: FIX_TIMEOUT_MS, elevated: true })
    } catch {
      // nothing to report
    }
    // a check that started before the fix ended answers for the old rules: it finishes while 'fixing' still hides it
    while (running) await running
    fixing = false
    await check()
  }

  return {
    get status() {
      return status
    },
    check,
    fix,
    dispose() {
      disposed = true
      schedulePoll(false)
    }
  }
}
