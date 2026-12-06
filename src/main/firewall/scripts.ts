import type { NetworkProfile } from '../../shared/protocol'

/** The fixed display name of the rule BCA adds (and replaces) for the LAN port. */
export const RULE_NAME = 'BCA (LAN)'

const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/
const PROFILES: readonly string[] = ['Private', 'Public', 'Domain']

/** A single-quoted PowerShell literal: no expansion; every quote PowerShell accepts (' and U+2018-U+201B) is doubled. */
function psString(value: string): string {
  if (value.length === 0 || /[\r\n\u0000]/.test(value)) throw new Error('invalid string for PowerShell')
  return `'${value.replace(/['‘’‚‛]/g, (q) => q + q)}'`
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
 * Rules, application filters and service filters are read in bulk and joined by InstanceID; only
 * candidate rules (this exe or any program, no store-app package or owner SID, no service) get a port-filter
 * lookup, because a per-rule lookup for every rule takes minutes. Windows PowerShell 5.1 compatible;
 * the output is ASCII-only JSON. Run through `-EncodedCommand` (see `encodeCommand`).
 */
export function queryScript(ip: string, exe: string, port: number): string {
  const ipLit = psString(checkIp(ip))
  const exeLit = psString(exe)
  checkPort(port)
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    // no console (a hidden child process) can make this throw; the JSON below is ASCII either way
    'try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }',
    `$ip = ${ipLit}`,
    `$exe = ${exeLit}`,
    '$idx = (Get-NetIPAddress -AddressFamily IPv4 -IPAddress $ip | Select-Object -First 1).InterfaceIndex',
    '$cat = (Get-NetConnectionProfile -InterfaceIndex $idx | Select-Object -First 1).NetworkCategory.ToString()',
    "if ($cat -eq 'DomainAuthenticated') { $cat = 'Domain' }",
    "$on = ((Get-NetFirewallProfile -Name $cat).Enabled.ToString() -eq 'True')",
    '$apps = @{}',
    'foreach ($a in @(Get-NetFirewallApplicationFilter -All -ErrorAction SilentlyContinue)) { $apps[$a.InstanceID] = $a }',
    '$svcs = @{}',
    'foreach ($v in @(Get-NetFirewallServiceFilter -All -ErrorAction SilentlyContinue)) { $svcs[$v.InstanceID] = $v }',
    '$rules = @(foreach ($r in @(Get-NetFirewallRule -Direction Inbound -Enabled True)) {',
    '  if ($r.Owner) { continue }',
    '  $app = $apps[$r.InstanceID]',
    '  $svc = $svcs[$r.InstanceID]',
    '  $prog = if ($app -and $app.Program) { [string]$app.Program } else { $null }',
    '  $pkg = if ($app -and $app.Package) { [string]$app.Package } else { $null }',
    '  $service = if ($svc -and $svc.Service) { [string]$svc.Service } else { $null }',
    "  $anyProg = (-not $prog) -or ($prog -eq 'Any')",
    '  if (-not ($anyProg -or ($prog -ieq $exe))) { continue }',
    "  if ($pkg -and $pkg -ne 'Any') { continue }",
    "  if ($service -and $service -ne 'Any') { continue }",
    '  $pf = $r | Get-NetFirewallPortFilter -ErrorAction SilentlyContinue',
    '  $known = [bool]($pf -and $pf.Protocol)',
    '  [pscustomobject]@{',
    '    action = $r.Action.ToString()',
    '    enabled = $true',
    "    direction = 'Inbound'",
    "    profiles = @($r.Profile.ToString() -split ',\\s*')",
    '    program = $prog',
    '    package = $null',
    '    service = $null',
    '    protocol = $(if ($known) { [string]$pf.Protocol } else { "" })',
    '    localPorts = @(if ($known) { $pf.LocalPort | ForEach-Object { [string]$_ } })',
    '    portsKnown = $known',
    '  }',
    '})',
    '$json = [pscustomobject]@{ profile = $cat; firewallOn = $on; rules = $rules } | ConvertTo-Json -Depth 5 -Compress',
    "[regex]::Replace($json, '[^\\x00-\\x7F]', { param($m) '\\u{0:x4}' -f [int][char]$m.Value })"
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
    'Get-NetFirewallRule -Direction Inbound -Action Block -Enabled True -ErrorAction SilentlyContinue | Where-Object { ($_ | Get-NetFirewallApplicationFilter).Program -ieq $exe } | Remove-NetFirewallRule',
    `New-NetFirewallRule -DisplayName ${nameLit} -Direction Inbound -Action Allow -Protocol TCP -LocalPort ${portNum} -Program ${exeLit} -Profile ${profile} | Out-Null`
  ].join('\n')
}

/** UTF-16LE base64, the form `powershell -EncodedCommand` expects. */
export function encodeCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64')
}
