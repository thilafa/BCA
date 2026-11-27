// LAN HTTPS: a certificate authority created once per PC (its key encrypted with the OS, never served) and a
// server certificate for this PC's LAN addresses, re-issued in memory whenever they change or expiry nears.
import * as crypto from 'node:crypto'
import * as path from 'node:path'
import { readIfExists, writeFileAtomic } from './persistence'
import { installReflectMetadata } from './reflectMetadata'
import type { SafeStorageLike } from './secrets'
import type { InterfaceMap } from './server'

const HOUR_MS = 3600_000
const DAY_MS = 24 * HOUR_MS
const CA_YEARS = 10
const SERVER_DAYS = 397
const RENEW_DAYS = 30
/** tablets whose clock runs a little behind still accept a certificate issued just now */
const CLOCK_SKEW_MS = HOUR_MS
const EC_P256 = { name: 'ECDSA', namedCurve: 'P-256' } as const
const SIGNING = { name: 'ECDSA', hash: 'SHA-256' } as const
const NAME_CONSTRAINTS_OID = '2.5.29.30'

/** What a leaked CA can still sign for: private IPv4 ranges, loopback and localhost, never a public site. */
export const PERMITTED_IP_RANGES = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8'] as const
export const PERMITTED_DNS_NAMES = ['localhost'] as const

export const TLS_NO_ENCRYPTION = 'THIS PC CANNOT ENCRYPT THE CERTIFICATE KEY (OS ENCRYPTION IS UNAVAILABLE)'
export const TLS_NOT_SAVED = 'THE CERTIFICATE FILES COULD NOT BE SAVED'
export const TLS_FAILED = 'THE CERTIFICATES COULD NOT BE CREATED'

/** Why LAN HTTPS cannot run, in plain words: never a path, a key or a stack trace. */
export class TlsUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TlsUnavailableError'
  }
}

async function loadLibs() {
  // tsyringe, loaded by @peculiar/x509, needs Reflect metadata before it loads: hence the dynamic imports
  installReflectMetadata()
  const [x509, asn1, schema] = await Promise.all([import('@peculiar/x509'), import('@peculiar/asn1-x509'), import('@peculiar/asn1-schema')])
  x509.cryptoProvider.set(crypto.webcrypto as unknown as Crypto)
  return { x509, asn1, schema }
}
let libs: ReturnType<typeof loadLibs> | null = null
/** The certificate libraries, loaded on first use (HTTPS off never loads them). */
export function certLibs(): ReturnType<typeof loadLibs> {
  libs ??= loadLibs().catch((e: unknown) => {
    libs = null
    throw e
  })
  return libs
}

/** The CA: its certificate and its PKCS#8 private key, both PEM. The key stays in this process and in ca.key.enc. */
export interface CaMaterial {
  certPem: string
  keyPem: string
}

/** A server certificate (PEM key and certificate, for Node's TLS) and what it was issued for. */
export interface ServerCert {
  key: string
  cert: string
  /** the LAN addresses in its SANs (besides 127.0.0.1), sorted */
  ips: string[]
  notAfter: Date
}

const isPrivateIPv4 = (address: string): boolean => {
  const [p, q] = address.split('.').map(Number)
  return p === 10 || (p === 192 && q === 168) || (p === 172 && q! >= 16 && q! <= 31)
}

/** This PC's private-range IPv4 addresses, unique and sorted: the SANs a tablet may reach it by. */
export function lanIPv4Set(interfaces: InterfaceMap): string[] {
  const out = new Set<string>()
  for (const addrs of Object.values(interfaces)) {
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal && isPrivateIPv4(a.address)) out.add(a.address)
  }
  return [...out].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
}

/** 16 random bytes as hex, top bit clear so the serial is a positive integer. */
function serialNumber(): string {
  const bytes = crypto.randomBytes(16)
  bytes[0] = bytes[0]! & 0x7f
  return bytes.toString('hex')
}

const exportKeyPem = (key: CryptoKey): string => crypto.KeyObject.from(key).export({ type: 'pkcs8', format: 'pem' }) as string

const generateKeys = (): Promise<CryptoKeyPair> => crypto.webcrypto.subtle.generateKey(EC_P256, true, ['sign', 'verify']) as Promise<CryptoKeyPair>

/** Creates a new CA: EC P-256, 10 years, CA:true pathLen 0, keyCertSign and cRLSign, critical name constraints. */
export async function createCa(now: Date = new Date()): Promise<CaMaterial> {
  const { x509, asn1, schema } = await certLibs()
  const keys = await generateKeys()
  const id = crypto.randomBytes(4).toString('hex').toUpperCase()
  const notAfter = new Date(now.getTime())
  notAfter.setUTCFullYear(notAfter.getUTCFullYear() + CA_YEARS)
  const permitted = new asn1.GeneralSubtrees([
    ...PERMITTED_IP_RANGES.map((iPAddress) => new asn1.GeneralSubtree({ base: new asn1.GeneralName({ iPAddress }) })),
    ...PERMITTED_DNS_NAMES.map((dNSName) => new asn1.GeneralSubtree({ base: new asn1.GeneralName({ dNSName }) }))
  ])
  const nameConstraints = schema.AsnConvert.serialize(new asn1.NameConstraints({ permittedSubtrees: permitted }))
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: serialNumber(),
    name: `CN=BCA Local CA (${id})`,
    notBefore: new Date(now.getTime() - CLOCK_SKEW_MS),
    notAfter,
    signingAlgorithm: SIGNING,
    keys,
    extensions: [
      new x509.BasicConstraintsExtension(true, 0, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign, true),
      new x509.Extension(NAME_CONSTRAINTS_OID, true, nameConstraints),
      await x509.SubjectKeyIdentifierExtension.create(keys.publicKey)
    ]
  })
  return { certPem: cert.toString('pem'), keyPem: exportKeyPem(keys.privateKey) }
}

/** Issues a server certificate signed by `ca` for localhost, 127.0.0.1 and `ips`: 397 days, or until the CA ends. */
export async function issueServerCert(ca: CaMaterial, ips: string[], now: Date = new Date()): Promise<ServerCert> {
  const { x509 } = await certLibs()
  const caCert = new x509.X509Certificate(ca.certPem)
  const caKeyDer = crypto.createPrivateKey(ca.keyPem).export({ type: 'pkcs8', format: 'der' })
  const signingKey = (await crypto.webcrypto.subtle.importKey('pkcs8', caKeyDer, EC_P256, false, ['sign'])) as CryptoKey
  const keys = await generateKeys()
  const sorted = [...new Set(ips)].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  const notAfter = new Date(Math.min(now.getTime() + SERVER_DAYS * DAY_MS, caCert.notAfter.getTime()))
  const cert = await x509.X509CertificateGenerator.create({
    serialNumber: serialNumber(),
    subject: 'CN=BCA LAN server',
    issuer: caCert.subject,
    notBefore: new Date(now.getTime() - CLOCK_SKEW_MS),
    notAfter,
    signingAlgorithm: SIGNING,
    publicKey: keys.publicKey,
    signingKey,
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature, true),
      new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth]),
      new x509.SubjectAlternativeNameExtension([
        { type: 'dns', value: 'localhost' },
        { type: 'ip', value: '127.0.0.1' },
        ...sorted.map((value) => ({ type: 'ip' as const, value }))
      ]),
      await x509.AuthorityKeyIdentifierExtension.create(caCert),
      await x509.SubjectKeyIdentifierExtension.create(keys.publicKey)
    ]
  })
  return { key: exportKeyPem(keys.privateKey), cert: cert.toString('pem'), ips: sorted, notAfter }
}

export interface TlsOptions {
  /** userData: the CA lives in `<dir>/tls/` */
  dir: string
  safeStorage: SafeStorageLike
  interfaces: () => InterfaceMap
  now?: () => Date
}

export interface Tls {
  /** the CA certificate (public; served at /ca.crt) */
  readonly caPem: string
  /** the CA's name as a tablet lists it, e.g. "BCA Local CA (1A2B3C4D)" */
  readonly caName: string
  /** the current server key and certificate */
  credentials(): { key: string; cert: string }
  /** Re-issues the server certificate when the LAN addresses changed or it expires within 30 days; true when it did. */
  refresh(): Promise<boolean>
}

/** The stored CA, or null when it is missing, unreadable, mismatched or about to expire (a new one is then made). */
function loadCa(certFile: string, keyFile: string, safeStorage: SafeStorageLike, now: Date): CaMaterial | null {
  try {
    const certPem = readIfExists(certFile)
    const blob = readIfExists(keyFile)
    if (certPem === null || blob === null) return null
    const keyPem = safeStorage.decryptString(Buffer.from(blob, 'base64'))
    const cert = new crypto.X509Certificate(certPem)
    if (!cert.ca || !cert.checkPrivateKey(crypto.createPrivateKey(keyPem))) return null
    if (new Date(cert.validTo).getTime() - now.getTime() < RENEW_DAYS * DAY_MS) return null
    return { certPem, keyPem }
  } catch {
    return null
  }
}

/**
 * Opens (or creates, once) the CA in `<dir>/tls/` and issues a server certificate for the current addresses.
 * The CA key is written only encrypted with safeStorage; the server key is never written. Throws
 * TlsUnavailableError when HTTPS cannot run here.
 */
export async function openTls(opts: TlsOptions): Promise<Tls> {
  const clock = opts.now ?? (() => new Date())
  if (!opts.safeStorage.isEncryptionAvailable()) throw new TlsUnavailableError(TLS_NO_ENCRYPTION)
  const certFile = path.join(opts.dir, 'tls', 'ca.crt')
  const keyFile = path.join(opts.dir, 'tls', 'ca.key.enc')
  let ca = loadCa(certFile, keyFile, opts.safeStorage, clock())
  if (!ca) {
    let created: CaMaterial
    let blob: string
    try {
      created = await createCa(clock())
      blob = opts.safeStorage.encryptString(created.keyPem).toString('base64')
    } catch {
      throw new TlsUnavailableError(TLS_FAILED)
    }
    try {
      // the key first: a certificate without its key is replaced on the next start
      await writeFileAtomic(keyFile, blob)
      await writeFileAtomic(certFile, created.certPem)
    } catch {
      throw new TlsUnavailableError(TLS_NOT_SAVED)
    }
    ca = created
  }
  const material = ca
  const issue = async (): Promise<ServerCert> => {
    try {
      return await issueServerCert(material, lanIPv4Set(opts.interfaces()), clock())
    } catch {
      throw new TlsUnavailableError(TLS_FAILED)
    }
  }
  let current = await issue()
  let credentials = { key: current.key, cert: current.cert }
  let refreshing: Promise<boolean> | null = null
  const caName = new crypto.X509Certificate(material.certPem).subject.replace(/^CN=/, '')

  return {
    caPem: material.certPem,
    caName,
    credentials: () => credentials,
    refresh() {
      refreshing ??= (async () => {
        const ips = lanIPv4Set(opts.interfaces())
        const sameIps = ips.length === current.ips.length && ips.every((ip, i) => ip === current.ips[i])
        if (sameIps && current.notAfter.getTime() - clock().getTime() > RENEW_DAYS * DAY_MS) return false
        current = await issue()
        credentials = { key: current.key, cert: current.cert }
        return true
      })().finally(() => (refreshing = null))
      return refreshing
    }
  }
}
