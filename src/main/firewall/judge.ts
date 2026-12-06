import path from 'node:path'
import type { NetworkProfile } from '../../shared/protocol'

/** The firewall query's JSON, as `queryScript` prints it. */
export interface FirewallFacts {
  profile: NetworkProfile
  firewallOn: boolean
  rules: {
    action: 'Allow' | 'Block'
    enabled: boolean
    direction: 'Inbound' | 'Outbound'
    /** 'Any' or profile names */
    profiles: string[]
    /** null or 'Any' = any program */
    program: string | null
    protocol: string
    /** 'Any', '4787' or '4700-4800' */
    localPorts: string[]
  }[]
}

type Rule = FirewallFacts['rules'][number]

const normPath = (p: string): string => path.win32.normalize(p).toLowerCase()

const coversProfile = (r: Rule, profile: NetworkProfile): boolean =>
  r.profiles.some((p) => {
    const v = p.trim().toLowerCase()
    return v === 'any' || v === 'all' || v === profile.toLowerCase()
  })

const coversPort = (r: Rule, port: number): boolean =>
  r.localPorts.some((p) => {
    const v = p.trim()
    if (v.toLowerCase() === 'any') return true
    const m = /^(\d+)(?:-(\d+))?$/.exec(v)
    if (!m) return false
    const lo = Number(m[1])
    const hi = m[2] === undefined ? lo : Number(m[2])
    return port >= lo && port <= hi
  })

const coversTcp = (r: Rule): boolean => {
  const v = r.protocol.trim().toLowerCase()
  return v === 'tcp' || v === 'any' || v === '6'
}

const isAnyProgram = (r: Rule): boolean => r.program === null || r.program.trim().toLowerCase() === 'any'

const isThisProgram = (r: Rule, exe: string): boolean =>
  r.program !== null && !isAnyProgram(r) && normPath(r.program) === normPath(exe)

/** Allowed when the firewall is off, or an inbound Allow covers this profile/TCP/port/program and no inbound Block for this exe covers the profile. */
export function judgeFirewall(facts: FirewallFacts, exe: string, port: number): 'allowed' | 'blocked' {
  if (!facts.firewallOn) return 'allowed'
  const inbound = facts.rules.filter((r) => r.enabled && r.direction === 'Inbound')
  const blocked = inbound.some(
    (r) => r.action === 'Block' && isThisProgram(r, exe) && coversProfile(r, facts.profile)
  )
  if (blocked) return 'blocked'
  const allowed = inbound.some(
    (r) =>
      r.action === 'Allow' &&
      coversProfile(r, facts.profile) &&
      coversTcp(r) &&
      coversPort(r, port) &&
      (isAnyProgram(r) || isThisProgram(r, exe))
  )
  return allowed ? 'allowed' : 'blocked'
}

const PROFILES: readonly string[] = ['Private', 'Public', 'Domain']

/** PowerShell's ConvertTo-Json collapses one-element arrays to a bare value and an empty one to null. */
const asList = (v: unknown): unknown[] | null => {
  if (v === null || v === undefined) return []
  if (Array.isArray(v)) return v
  return [v]
}

const asStrings = (v: unknown): string[] | null => {
  const list = asList(v)
  if (!list || !list.every((x) => typeof x === 'string')) return null
  return list as string[]
}

function parseRule(raw: unknown): Rule | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  if (r.action !== 'Allow' && r.action !== 'Block') return null
  if (r.direction !== 'Inbound' && r.direction !== 'Outbound') return null
  if (typeof r.enabled !== 'boolean' || typeof r.protocol !== 'string') return null
  if (r.program !== null && typeof r.program !== 'string') return null
  const profiles = asStrings(r.profiles)
  const localPorts = asStrings(r.localPorts)
  if (!profiles || !localPorts) return null
  return {
    action: r.action,
    enabled: r.enabled,
    direction: r.direction,
    profiles,
    program: r.program as string | null,
    protocol: r.protocol,
    localPorts
  }
}

/** Parses the query's stdout; null when it is not the expected JSON. */
export function parseFacts(stdout: string): FirewallFacts | null {
  let raw: unknown
  try {
    raw = JSON.parse(stdout)
  } catch {
    return null
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  if (typeof o.profile !== 'string' || !PROFILES.includes(o.profile)) return null
  if (typeof o.firewallOn !== 'boolean') return null
  const list = asList(o.rules)
  if (!list) return null
  const rules: Rule[] = []
  for (const item of list) {
    const rule = parseRule(item)
    if (!rule) return null
    rules.push(rule)
  }
  return { profile: o.profile as NetworkProfile, firewallOn: o.firewallOn, rules }
}
