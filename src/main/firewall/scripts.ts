import type { NetworkProfile } from '../../shared/protocol'

/** The fixed display name of the rule BCA adds (and replaces) for the LAN port. */
export const RULE_NAME = 'BCA (LAN)'

const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/
const PROFILES: readonly string[] = ['Private', 'Public', 'Domain']

/** A single-quoted PowerShell literal: no expansion, `'` doubled. */
function psString(value: string): string {
  if (value.length === 0 || /[\r\n\0]/.test(value)) throw new Error('invalid string for PowerShell')
  return `'${value.replace(/'/g, "''")}'`
}

function checkPort(port: number): number {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('invalid port')
  return port
}

function checkIp(ip: string): string {
  if (!IPV4.test(ip)) throw new Error('invalid IPv4 address')
  return ip
}

/**
 * Read-only query (no admin): prints the FirewallFacts JSON for the network that carries `ip`.
 * Run through `-EncodedCommand` (see `encodeCommand`).
 */
export function queryScript(ip: string, exe: string, port: number): string {
  const ipLit = psString(checkIp(ip))
  const exeLit = psString(exe)
  const portNum = checkPort(port)
  return [
    "$ErrorActionPreference = 'Stop'",
    `$ip = ${ipLit}`,
    `$exe = ${exeLit}`,
    `$port = ${portNum}`,
    '$idx = (Get-NetIPAddress -AddressFamily IPv4 -IPAddress $ip | Select-Object -First 1).InterfaceIndex',
    '$cat = (Get-NetConnectionProfile -InterfaceIndex $idx | Select-Object -First 1).NetworkCategory.ToString()',
    "if ($cat -eq 'DomainAuthenticated') { $cat = 'Domain' }",
    "$on = ((Get-NetFirewallProfile -Name $cat).Enabled.ToString() -eq 'True')",
    '$rules = @()',
    "foreach ($r in (Get-NetFirewallRule -Direction Inbound -Enabled True)) {",
    '  $app = $r | Get-NetFirewallApplicationFilter',
    '  $pf = $r | Get-NetFirewallPortFilter',
    '  $rules += [pscustomobject]@{',
    '    action = $r.Action.ToString()',
    '    enabled = $true',
    "    direction = 'Inbound'",
    "    profiles = @($r.Profile.ToString() -split ',\\s*')",
    '    program = $(if ($app.Program) { [string]$app.Program } else { $null })',
    '    protocol = [string]$pf.Protocol',
    '    localPorts = @($pf.LocalPort | ForEach-Object { [string]$_ })',
    '  }',
    '}',
    '[pscustomobject]@{ profile = $cat; firewallOn = $on; rules = $rules } | ConvertTo-Json -Depth 5 -Compress'
  ].join('\n')
}

/**
 * The elevated part of FIX: removes BCA's earlier rule and enabled inbound Block rules for this exe,
 * then adds the Allow rule for the LAN port on `profile`. The caller launches it with `RunAs`.
 */
export function fixScript(exe: string, port: number, profile: NetworkProfile): string {
  const exeLit = psString(exe)
  const portNum = checkPort(port)
  if (!PROFILES.includes(profile)) throw new Error('invalid network profile')
  const nameLit = psString(RULE_NAME)
  return [
    "$ErrorActionPreference = 'Stop'",
    `$exe = ${exeLit}`,
    `Remove-NetFirewallRule -DisplayName ${nameLit} -ErrorAction SilentlyContinue`,
    "Get-NetFirewallRule -Direction Inbound -Action Block -Enabled True | Where-Object { ($_ | Get-NetFirewallApplicationFilter).Program -ieq $exe } | Remove-NetFirewallRule",
    `New-NetFirewallRule -DisplayName ${nameLit} -Direction Inbound -Action Allow -Protocol TCP -LocalPort ${portNum} -Program ${exeLit} -Profile ${profile} | Out-Null`
  ].join('\n')
}

/** UTF-16LE base64, the form `powershell -EncodedCommand` expects. */
export function encodeCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64')
}
