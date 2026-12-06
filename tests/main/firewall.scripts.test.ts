import { describe, expect, it } from 'vitest'
import { RULE_NAME, encodeCommand, fixScript, queryScript } from '../../src/main/firewall/scripts'

const EXE = 'C:\\Users\\Artemis\\AppData\\Local\\Programs\\BCA\\BCA.exe'
const decode = (b64: string): string => Buffer.from(b64, 'base64').toString('utf16le')

describe('scripts', () => {
  it('names the rule', () => {
    expect(RULE_NAME).toBe('BCA (LAN)')
  })
  it('encodeCommand round-trips as UTF-16LE base64', () => {
    const s = "Write-Output 'é ü — ok'"
    expect(decode(encodeCommand(s))).toBe(s)
  })
  it('quotes an exe path with an apostrophe and spaces safely', () => {
    const exe = "C:\\Program Files\\O'Brien's BCA\\BCA.exe"
    for (const script of [queryScript('192.168.1.20', exe, 4787), fixScript(exe, 4787, 'Private')]) {
      expect(script).toContain("'C:\\Program Files\\O''Brien''s BCA\\BCA.exe'")
      expect(script).not.toContain("O'Brien's")
    }
  })
  it('a hostile exe cannot break out of its literal', () => {
    const exe = "x'; Remove-Item C:\\ -Recurse; '"
    const s = fixScript(exe, 4787, 'Private')
    expect(s).toContain("'x''; Remove-Item C:\\ -Recurse; '''")
  })
  it('doubles Unicode single quotes too', () => {
    const exe = 'C:\\Users\\O\u2019Brien\u2018s\\BCA.exe'
    for (const script of [queryScript('10.0.0.1', exe, 4787), fixScript(exe, 4787, 'Private')]) {
      expect(script).toContain('O\u2019\u2019Brien\u2018\u2018s')
    }
  })
  it('queryScript reads filters in bulk, escapes non-ASCII output and fixes the output encoding', () => {
    const s = queryScript('10.0.0.1', 'C:\\Users\\João\\BCA.exe', 4787)
    expect(s).toContain('Get-NetFirewallApplicationFilter -All')
    expect(s).toContain('Get-NetFirewallServiceFilter -All')
    expect(s).not.toContain('Get-NetFirewallPortFilter -All')
    expect(s).toContain('OutputEncoding')
    expect(s).toContain('[^\\x00-\\x7F]')
  })
  it('fixScript does not abort when there are no Block rules', () => {
    const line = fixScript(EXE, 4787, 'Private')
      .split('\n')
      .find((l) => l.includes('-Action Block'))
    expect(line).toContain('-ErrorAction SilentlyContinue')
  })
  it('fixScript removes its rule and Block rules, then adds the allow rule', () => {
    const s = fixScript(EXE, 4787, 'Public')
    expect(s).toContain("Remove-NetFirewallRule -DisplayName 'BCA (LAN)'")
    expect(s).toMatch(/-Action Block/)
    expect(s).toContain(
      `New-NetFirewallRule -DisplayName 'BCA (LAN)' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 4787 -Program '${EXE}' -Profile Public`
    )
    expect(s.indexOf('Remove-NetFirewallRule')).toBeLessThan(s.indexOf('New-NetFirewallRule'))
  })
  it('queryScript uses the ip, port and exe and prints JSON', () => {
    const s = queryScript('192.168.1.20', EXE, 4787)
    expect(s).toContain("'192.168.1.20'")
    expect(s).toContain(`'${EXE}'`)
    expect(s).toContain('ConvertTo-Json')
  })
  it('rejects bad ips and ports', () => {
    for (const ip of ['', 'abc', '1.2.3', '256.1.1.1', "1.1.1.1'; x", '1.1.1.1\n', '1.1.1.1.1']) {
      expect(() => queryScript(ip, EXE, 4787)).toThrow()
    }
    for (const port of [0, -1, 65536, 1.5, NaN, Infinity]) {
      expect(() => queryScript('10.0.0.1', EXE, port)).toThrow()
      expect(() => fixScript(EXE, port, 'Private')).toThrow()
    }
    expect(() => queryScript('10.0.0.1', EXE, 65535)).not.toThrow()
    expect(() => queryScript('10.0.0.1', EXE, 1)).not.toThrow()
  })
  it('rejects a bad profile and an empty or multi-line exe', () => {
    expect(() => fixScript(EXE, 4787, 'Any' as never)).toThrow()
    expect(() => fixScript('', 4787, 'Private')).toThrow()
    expect(() => fixScript('a\nb', 4787, 'Private')).toThrow()
  })
})
