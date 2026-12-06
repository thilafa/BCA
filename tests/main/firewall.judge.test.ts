import { describe, expect, it } from 'vitest'
import { judgeFirewall, parseFacts, type FirewallFacts } from '../../src/main/firewall/judge'

const EXE = 'C:\\Users\\Artemis\\AppData\\Local\\Programs\\BCA\\BCA.exe'

type Rule = FirewallFacts['rules'][number]
const rule = (over: Partial<Rule> = {}): Rule => ({
  action: 'Allow',
  enabled: true,
  direction: 'Inbound',
  profiles: ['Private'],
  program: EXE,
  protocol: 'TCP',
  localPorts: ['Any'],
  ...over
})
const facts = (rules: Rule[], over: Partial<FirewallFacts> = {}): FirewallFacts => ({
  profile: 'Private',
  firewallOn: true,
  rules,
  ...over
})

describe('judgeFirewall', () => {
  it('allows everything when the firewall is off', () => {
    expect(judgeFirewall(facts([], { firewallOn: false }), EXE, 4787)).toBe('allowed')
  })
  it('blocks when no rule exists', () => {
    expect(judgeFirewall(facts([]), EXE, 4787)).toBe('blocked')
  })
  it('allows by program', () => {
    expect(judgeFirewall(facts([rule()]), EXE, 4787)).toBe('allowed')
  })
  it('allows by port alone', () => {
    const r = rule({ program: null, localPorts: ['4787'] })
    expect(judgeFirewall(facts([r]), EXE, 4787)).toBe('allowed')
  })
  it('does not allow an unrelated program on another port', () => {
    const r = rule({ program: 'C:\\other\\app.exe', localPorts: ['80'] })
    expect(judgeFirewall(facts([r]), EXE, 4787)).toBe('blocked')
  })
  it('judges the owner case (Query User rules, Public only, lower-case path) as blocked on Private', () => {
    const lower = EXE.toLowerCase()
    const rules = [
      rule({ profiles: ['Public'], program: lower, protocol: 'TCP' }),
      rule({ profiles: ['Public'], program: lower, protocol: 'UDP' })
    ]
    expect(judgeFirewall(facts(rules), EXE, 4787)).toBe('blocked')
  })
  it('allows when the profile list contains the profile or Any', () => {
    expect(judgeFirewall(facts([rule({ profiles: ['Public', 'Private'] })]), EXE, 4787)).toBe('allowed')
    expect(judgeFirewall(facts([rule({ profiles: ['Any'] })]), EXE, 4787)).toBe('allowed')
  })
  it('lets a Block for this exe on this profile win over an Allow', () => {
    const rules = [rule(), rule({ action: 'Block' })]
    expect(judgeFirewall(facts(rules), EXE, 4787)).toBe('blocked')
  })
  it('ignores a Block on another profile', () => {
    const rules = [rule(), rule({ action: 'Block', profiles: ['Public'] })]
    expect(judgeFirewall(facts(rules), EXE, 4787)).toBe('allowed')
  })
  it('ignores a Block for another program', () => {
    const rules = [rule(), rule({ action: 'Block', program: 'C:\\x\\y.exe' })]
    expect(judgeFirewall(facts(rules), EXE, 4787)).toBe('allowed')
  })
  it('ignores disabled and outbound rules', () => {
    expect(judgeFirewall(facts([rule({ enabled: false })]), EXE, 4787)).toBe('blocked')
    expect(judgeFirewall(facts([rule({ direction: 'Outbound' })]), EXE, 4787)).toBe('blocked')
    const rules = [rule(), rule({ action: 'Block', enabled: false })]
    expect(judgeFirewall(facts(rules), EXE, 4787)).toBe('allowed')
  })
  it('matches port ranges', () => {
    expect(judgeFirewall(facts([rule({ program: null, localPorts: ['4700-4800'] })]), EXE, 4787)).toBe('allowed')
    expect(judgeFirewall(facts([rule({ program: null, localPorts: ['4700-4786'] })]), EXE, 4787)).toBe('blocked')
  })
  it('compares programs case-insensitively after normalising', () => {
    const r = rule({ program: 'c:/users/artemis/appdata/local/programs/bca/bca.exe' })
    expect(judgeFirewall(facts([r]), EXE, 4787)).toBe('allowed')
  })
  it('treats program Any as any program, and protocol Any as TCP', () => {
    expect(judgeFirewall(facts([rule({ program: 'Any', protocol: 'Any' })]), EXE, 4787)).toBe('allowed')
  })
  it('does not accept a UDP-only allow', () => {
    expect(judgeFirewall(facts([rule({ protocol: 'UDP' })]), EXE, 4787)).toBe('blocked')
  })
})

describe('parseFacts', () => {
  it('parses the query output', () => {
    const f = facts([rule()])
    expect(parseFacts(JSON.stringify(f))).toEqual(f)
  })
  it('accepts PowerShell single values where arrays were collapsed, and a single rule object', () => {
    const raw = {
      profile: 'Private',
      firewallOn: true,
      rules: { ...rule(), profiles: 'Public', localPorts: '4787' }
    }
    const f = parseFacts(JSON.stringify(raw))
    expect(f?.rules).toHaveLength(1)
    expect(f?.rules[0].profiles).toEqual(['Public'])
    expect(f?.rules[0].localPorts).toEqual(['4787'])
  })
  it('accepts no rules at all', () => {
    expect(parseFacts('{"profile":"Public","firewallOn":true,"rules":null}')?.rules).toEqual([])
  })
  it('returns null for junk', () => {
    expect(parseFacts('')).toBeNull()
    expect(parseFacts('not json')).toBeNull()
    expect(parseFacts('[]')).toBeNull()
    expect(parseFacts('{"profile":"Weird","firewallOn":true,"rules":[]}')).toBeNull()
    expect(parseFacts('{"profile":"Private","firewallOn":"yes","rules":[]}')).toBeNull()
    expect(parseFacts('{"profile":"Private","firewallOn":true,"rules":[{"action":"Maybe"}]}')).toBeNull()
  })
})
