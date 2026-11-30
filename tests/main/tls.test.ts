import { X509Certificate, createPrivateKey } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InterfaceMap } from '../../src/main/server'
import type { SafeStorageLike } from '../../src/main/secrets'
import { certLibs, createCa, issueServerCert, lanIPv4Set, openTls, TLS_NO_ENCRYPTION, TLS_UNREADABLE, TlsUnavailableError, type CaMaterial } from '../../src/main/tls'

const HOUR = 3600_000
const DAY = 24 * HOUR
const NOW = new Date('2026-11-26T12:00:00Z')

/** reversible and never the plain text: enough to tell an encrypted file from a plain one */
const fakeSafeStorage = (available = true): SafeStorageLike & { encrypted: number } => {
  const s = {
    encrypted: 0,
    isEncryptionAvailable: () => available,
    encryptString: (plain: string) => {
      s.encrypted++
      return Buffer.from(Buffer.from(plain, 'utf8').map((b) => b ^ 0x5a))
    },
    decryptString: (enc: Buffer) => Buffer.from(enc.map((b) => b ^ 0x5a)).toString('utf8')
  }
  return s
}

const iface = (...addresses: string[]): InterfaceMap => ({
  'Wi-Fi': addresses.map((address) => ({ address, family: 'IPv4', internal: false, netmask: '', mac: '', cidr: null })) as unknown as InterfaceMap[string],
  Loopback: [{ address: '127.0.0.1', family: 'IPv4', internal: true, netmask: '', mac: '', cidr: null }] as unknown as InterfaceMap[string]
})

let ca: CaMaterial
let x509: Awaited<ReturnType<typeof certLibs>>['x509']
let asn1: Awaited<ReturnType<typeof certLibs>>['asn1']
let schema: Awaited<ReturnType<typeof certLibs>>['schema']
// the first run loads the certificate libraries and makes a key pair: on a busy machine that has taken over 10 s
beforeEach(async () => {
  ;({ x509, asn1, schema } = await certLibs())
  ca ??= await createCa(NOW)
}, 30_000)

describe('createCa', () => {
  it('is an EC P-256 CA, path length 0, keyCertSign and cRLSign only, valid 10 years, named with a short random id', () => {
    const cert = new X509Certificate(ca.certPem)
    expect(cert.ca).toBe(true)
    expect(cert.publicKey.asymmetricKeyType).toBe('ec')
    expect(cert.publicKey.asymmetricKeyDetails?.namedCurve).toBe('prime256v1')
    expect(cert.subject).toMatch(/^CN=BCA Local CA \([0-9A-F]{8}\)$/)
    expect(cert.issuer).toBe(cert.subject)
    expect(new Date(cert.validFrom).getTime()).toBe(NOW.getTime() - HOUR)
    expect(new Date(cert.validTo).getUTCFullYear()).toBe(2036)
    const parsed = new x509.X509Certificate(ca.certPem)
    const bc = parsed.getExtension(x509.BasicConstraintsExtension)!
    expect([bc.critical, bc.ca, bc.pathLength]).toEqual([true, true, 0])
    const ku = parsed.getExtension(x509.KeyUsagesExtension)!
    expect(ku.critical).toBe(true)
    expect(ku.usages).toBe(x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign)
    expect(createPrivateKey(ca.keyPem).asymmetricKeyType).toBe('ec')
    expect(cert.checkPrivateKey(createPrivateKey(ca.keyPem))).toBe(true)
  })

  it('has critical name constraints permitting exactly the private IPv4 ranges, loopback and localhost', () => {
    const ext = new x509.X509Certificate(ca.certPem).getExtension('2.5.29.30')!
    expect(ext.critical).toBe(true)
    const nc = schema.AsnConvert.parse(ext.value, asn1.NameConstraints)
    expect(nc.excludedSubtrees).toBeUndefined()
    const permitted = [...nc.permittedSubtrees!].map((s) => new x509.GeneralName(s.base).toJSON())
    expect(permitted).toEqual([
      { type: 'ip', value: '10.0.0.0/8' },
      { type: 'ip', value: '172.16.0.0/12' },
      { type: 'ip', value: '192.168.0.0/16' },
      { type: 'ip', value: '127.0.0.0/8' },
      { type: 'dns', value: 'localhost' }
    ])
  })

  it('gives two CAs different names and keys', async () => {
    const other = await createCa(NOW)
    expect(new X509Certificate(other.certPem).subject).not.toBe(new X509Certificate(ca.certPem).subject)
    expect(other.keyPem).not.toBe(ca.keyPem)
  })

  it('never carries the PC name or the Windows user name', () => {
    const der = new X509Certificate(ca.certPem).raw.toString('latin1').toLowerCase()
    for (const name of [hostname(), userInfo().username].filter((n) => n.length >= 3)) expect(der).not.toContain(name.toLowerCase())
  })
})

describe('issueServerCert', () => {
  it('has the LAN addresses, localhost and 127.0.0.1 as SANs and verifies against the CA', async () => {
    const server = await issueServerCert(ca, ['192.168.1.20', '10.0.0.5'], NOW)
    const cert = new X509Certificate(server.cert)
    const caCert = new X509Certificate(ca.certPem)
    expect(cert.subjectAltName).toBe('DNS:localhost, IP Address:127.0.0.1, IP Address:10.0.0.5, IP Address:192.168.1.20')
    expect(cert.ca).toBe(false)
    expect(cert.checkIssued(caCert)).toBe(true)
    expect(cert.verify(caCert.publicKey)).toBe(true)
    expect(cert.checkPrivateKey(createPrivateKey(server.key))).toBe(true)
    expect(cert.keyUsage).toEqual(['1.3.6.1.5.5.7.3.1'])
    expect(new Date(cert.validFrom).getTime()).toBe(NOW.getTime() - HOUR)
    expect(new Date(cert.validTo).getTime()).toBe(NOW.getTime() + 397 * DAY)
    expect(server.notAfter.getTime()).toBe(NOW.getTime() + 397 * DAY)
    expect(server.ips).toEqual(['10.0.0.5', '192.168.1.20'])
    expect(cert.serialNumber).toMatch(/^[0-9A-F]{32}$/)
    const parsed = new x509.X509Certificate(server.cert)
    const ku = parsed.getExtension(x509.KeyUsagesExtension)!
    expect([ku.critical, ku.usages]).toEqual([true, x509.KeyUsageFlags.digitalSignature])
    expect(parsed.getExtension(x509.BasicConstraintsExtension)!.ca).toBe(false)
  })

  it('does not verify against a CA with a different id', async () => {
    const server = new X509Certificate((await issueServerCert(ca, ['192.168.1.20'], NOW)).cert)
    const other = new X509Certificate((await createCa(NOW)).certPem)
    expect(server.checkIssued(other)).toBe(false)
    expect(server.verify(other.publicKey)).toBe(false)
  })

  it('never outlives the CA', async () => {
    const caEnd = new Date(new X509Certificate(ca.certPem).validTo)
    const server = await issueServerCert(ca, [], new Date(caEnd.getTime() - 100 * DAY))
    expect(server.notAfter.getTime()).toBe(caEnd.getTime())
  })
})

describe('lanIPv4Set', () => {
  it('lists the private IPv4 addresses of this PC once, sorted; public, internal and IPv6 addresses are left out', () => {
    const map: InterfaceMap = {
      ...iface('192.168.1.20', '8.8.8.8', '169.254.3.4'),
      'vEthernet (WSL)': iface('172.23.240.1', '192.168.1.20')['Wi-Fi'],
      v6: [{ address: 'fe80::1', family: 'IPv6', internal: false, netmask: '', mac: '', cidr: null, scopeid: 0 }] as unknown as InterfaceMap[string]
    }
    expect(lanIPv4Set(map)).toEqual(['172.23.240.1', '192.168.1.20'])
  })
})

describe('openTls', () => {
  let dir: string
  let interfaces: InterfaceMap
  let now: Date
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'bca-tls-'))
    interfaces = iface('192.168.1.20')
    now = NOW
  })
  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(dir, { recursive: true, force: true })
  })
  const open = (safeStorage: SafeStorageLike = fakeSafeStorage()) => openTls({ dir, safeStorage, interfaces: () => interfaces, now: () => now })

  it('creates the CA once: the certificate as PEM, the key only encrypted; a second open reuses it', async () => {
    const safe = fakeSafeStorage()
    const first = await open(safe)
    const certFile = readFileSync(join(dir, 'tls', 'ca.crt'), 'utf8')
    expect(certFile).toBe(first.caPem)
    expect(certFile).toMatch(/^-----BEGIN CERTIFICATE-----/)
    expect(certFile).not.toContain('PRIVATE KEY')
    const keyFile = readFileSync(join(dir, 'tls', 'ca.key.enc'), 'utf8')
    expect(keyFile).not.toContain('PRIVATE KEY')
    // split so this file never holds the whole header (scripts/check-public-ready.mjs)
    expect(safe.decryptString(Buffer.from(keyFile, 'base64')).startsWith('-----BEGIN ' + 'PRIVATE KEY-----')).toBe(true)
    const second = await open(safe)
    expect(second.caPem).toBe(first.caPem)
    expect(new X509Certificate(second.credentials().cert).checkIssued(new X509Certificate(first.caPem))).toBe(true)
  })

  it('issues the server certificate for the current addresses and keeps it in memory only', async () => {
    const t = await open()
    expect(new X509Certificate(t.credentials().cert).subjectAltName).toBe('DNS:localhost, IP Address:127.0.0.1, IP Address:192.168.1.20')
    expect(t.ips()).toEqual(['192.168.1.20'])
    expect(existsSync(join(dir, 'tls', 'server.key'))).toBe(false)
    expect(t.caName).toBe(new X509Certificate(t.caPem).subject.slice(3))
  })

  it('re-issues the server certificate when an address changes, and only then', async () => {
    const t = await open()
    const before = t.credentials()
    expect(await t.refresh()).toBe(false)
    expect(t.credentials()).toBe(before)
    interfaces = iface('192.168.1.20', '10.0.0.7')
    expect(await t.refresh()).toBe(true)
    const after = new X509Certificate(t.credentials().cert)
    expect(after.subjectAltName).toBe('DNS:localhost, IP Address:127.0.0.1, IP Address:10.0.0.7, IP Address:192.168.1.20')
    expect(t.ips()).toEqual(['10.0.0.7', '192.168.1.20'])
    expect(after.checkIssued(new X509Certificate(t.caPem))).toBe(true)
    expect(t.credentials().key).not.toBe(before.key)
  })

  it('re-issues 30 days before the server certificate expires', async () => {
    const t = await open()
    const before = t.credentials()
    now = new Date(NOW.getTime() + 366 * DAY)
    expect(await t.refresh()).toBe(false)
    now = new Date(NOW.getTime() + 368 * DAY)
    expect(await t.refresh()).toBe(true)
    expect(t.credentials()).not.toBe(before)
    expect(new Date(new X509Certificate(t.credentials().cert).validTo).getTime()).toBe(now.getTime() + 397 * DAY)
  })

  it('is unavailable without OS encryption and writes no key file', async () => {
    const err = await open(fakeSafeStorage(false)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TlsUnavailableError)
    expect((err as Error).message).toBe(TLS_NO_ENCRYPTION)
    expect(existsSync(join(dir, 'tls', 'ca.key.enc'))).toBe(false)
    expect(existsSync(join(dir, 'tls', 'ca.crt'))).toBe(false)
  })

  it('replaces a CA that can never work, moving the old files aside first, and says so until acknowledged', async () => {
    const first = await open()
    expect(first.caReplaced).toBe(false)
    const keyBefore = readFileSync(join(dir, 'tls', 'ca.key.enc'), 'utf8')
    writeFileSync(join(dir, 'tls', 'ca.key.enc'), 'not a key')
    const second = await open()
    expect(second.caPem).not.toBe(first.caPem)
    expect(second.caReplaced).toBe(true)
    expect(readFileSync(join(dir, 'tls', 'ca.key.enc.bad'), 'utf8')).toBe('not a key')
    expect(readFileSync(join(dir, 'tls', 'ca.crt.bad'), 'utf8')).toBe(first.caPem)
    expect(keyBefore).not.toBe('not a key')
    // the notice survives a restart until the owner acknowledges it
    const reopened = await open()
    expect(reopened.caPem).toBe(second.caPem)
    expect(reopened.caReplaced).toBe(true)
    await reopened.acknowledgeReplaced()
    expect(reopened.caReplaced).toBe(false)
    expect((await open()).caReplaced).toBe(false)
    // a certificate that does not match its key, and one that cannot be parsed
    const other = await createCa(NOW)
    writeFileSync(join(dir, 'tls', 'ca.crt'), other.certPem)
    const third = await open()
    expect(third.caPem).not.toBe(other.certPem)
    expect(third.caReplaced).toBe(true)
    expect(readFileSync(join(dir, 'tls', 'ca.crt.bad'), 'utf8')).toBe(other.certPem)
    expect(new X509Certificate(third.credentials().cert).checkIssued(new X509Certificate(third.caPem))).toBe(true)
    writeFileSync(join(dir, 'tls', 'ca.crt'), 'garbage')
    expect((await open()).caPem).not.toBe(third.caPem)
  })

  it('a first CA (no files yet) is not a replacement', async () => {
    expect((await open()).caReplaced).toBe(false)
    expect(existsSync(join(dir, 'tls', 'ca.replaced'))).toBe(false)
  })

  it('a CA file that exists but cannot be read is left alone: unavailable, nothing written', async () => {
    const first = await open()
    const key = readFileSync(join(dir, 'tls', 'ca.key.enc'), 'utf8')
    rmSync(join(dir, 'tls', 'ca.crt'))
    mkdirSync(join(dir, 'tls', 'ca.crt')) // reading it fails with EISDIR, like EACCES or EBUSY would
    const err = (await open().catch((e: unknown) => e)) as Error
    expect(err).toBeInstanceOf(TlsUnavailableError)
    expect(err.message).toBe(TLS_UNREADABLE)
    expect(readFileSync(join(dir, 'tls', 'ca.key.enc'), 'utf8')).toBe(key)
    expect(existsSync(join(dir, 'tls', 'ca.key.enc.bad'))).toBe(false)
    expect(existsSync(join(dir, 'tls', 'ca.replaced'))).toBe(false)
    rmSync(join(dir, 'tls', 'ca.crt'), { recursive: true })
    writeFileSync(join(dir, 'tls', 'ca.crt'), first.caPem)
    expect((await open()).caPem).toBe(first.caPem)
  })

  it('shows the CA fingerprint as tablets do: the first 8 bytes of its SHA-256', async () => {
    const t = await open()
    expect(t.caFingerprint).toMatch(/^([0-9A-F]{2}:){7}[0-9A-F]{2}$/)
    expect(new X509Certificate(t.caPem).fingerprint256.startsWith(t.caFingerprint + ':')).toBe(true)
  })

  it('in the CA\'s last 30 days: says it expires soon and does not re-issue on every check', async () => {
    const t0 = await open()
    const caEnd = new Date(new X509Certificate(t0.caPem).validTo).getTime()
    expect(t0.caExpiresSoon()).toBe(false)
    now = new Date(caEnd - 10 * DAY)
    const t = await open()
    expect(t.caPem).toBe(t0.caPem)
    expect(t.caExpiresSoon()).toBe(true)
    expect(new Date(new X509Certificate(t.credentials().cert).validTo).getTime()).toBe(caEnd)
    expect(await t.refresh()).toBe(false)
    now = new Date(caEnd - 9 * DAY)
    expect(await t.refresh()).toBe(false)
    // once the CA has ended, the next start makes a new one (and tells the owner)
    now = new Date(caEnd + DAY)
    const renewed = await open()
    expect(renewed.caPem).not.toBe(t0.caPem)
    expect(renewed.caReplaced).toBe(true)
  })

  it('a failure to save explains itself without a path', async () => {
    writeFileSync(join(dir, 'tls'), 'a file where the folder goes')
    const err = (await open().catch((e: unknown) => e)) as Error
    expect(err).toBeInstanceOf(TlsUnavailableError)
    expect(err.message).not.toContain(dir)
    expect(err.message).not.toContain(userInfo().username)
  })

  it('never writes a private key to the console', async () => {
    const spies = (['log', 'error', 'warn', 'info', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}))
    const t = await open()
    interfaces = iface('10.0.0.9')
    await t.refresh()
    await open(fakeSafeStorage(false)).catch(() => {})
    const printed = spies.flatMap((s) => s.mock.calls.flat().map(String)).join('\n')
    expect(printed).not.toContain('PRIVATE KEY')
    expect(printed).not.toContain(t.credentials().key.split('\n')[1])
  })
})
