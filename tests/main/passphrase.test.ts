import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  bearer,
  channelRootOf,
  createPassphraseSource,
  passphraseInProfile,
  passphraseProblem,
  profileFiles,
  readProfilePassphrase
} from '../../src/main/telemetry/passphrase'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

/** a channel folder with one profile per entry: client folder name → attributes.xml text, oldest first */
function channel(profiles: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bca-live-'))
  dirs.push(root)
  let t = Date.now() / 1000 - 1000
  for (const [client, xml] of Object.entries(profiles)) {
    const dir = path.join(root, 'USER', 'Client', client, 'Profiles', 'default')
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, 'attributes.xml')
    fs.writeFileSync(file, xml)
    t += 10
    fs.utimesSync(file, t, t)
  }
  return root
}

const profile = (value: string | null): string =>
  `<Attributes Version="1">\n <Attr name="AutoZoomOnSelectedTarget" value="1"/>\n${value === null ? '' : ` <Attr name="GameTelemetryPassphrase" value="${value}"/>\n`}</Attributes>`

describe('passphraseProblem', () => {
  it('takes printable ASCII up to 128 characters, trimmed', () => {
    expect(passphraseProblem('  pilot-vanguard missile\n')).toBeNull()
    expect(passphraseProblem('x'.repeat(128))).toBeNull()
  })
  it('refuses empty, too long, non-ASCII and non-text, without echoing it', () => {
    expect(passphraseProblem('   ')).toBe('the passphrase is empty')
    expect(passphraseProblem('x'.repeat(129))).toMatch(/longer than 128/)
    expect(passphraseProblem('pilot-vänguard')).toMatch(/printable ASCII/)
    expect(passphraseProblem('a\u0007b')).toMatch(/printable ASCII/)
    expect(passphraseProblem(42)).toBe('the passphrase must be text')
  })
  it('builds the Bearer value', () => {
    expect(bearer('abc')).toBe('Bearer abc')
  })
})

describe('passphraseInProfile', () => {
  it('finds the attribute in any attribute order and decodes XML entities', () => {
    expect(passphraseInProfile(profile('abc-123'))).toEqual({ found: 'abc-123' })
    expect(passphraseInProfile(`<Attributes><Attr value='a&amp;b&#33;' name='GameTelemetryPassphrase' /></Attributes>`)).toEqual({ found: 'a&b!' })
  })
  it('reports a missing, empty or invalid passphrase', () => {
    expect(passphraseInProfile(profile(null))).toEqual({ miss: 'missing' })
    expect(passphraseInProfile(profile(''))).toEqual({ miss: 'missing' })
    expect(passphraseInProfile('<Attr name="GameTelemetryPassphrase"/>')).toEqual({ miss: 'missing' })
    expect(passphraseInProfile(profile('caf&#233;'))).toEqual({ miss: 'invalid' })
    expect(passphraseInProfile(profile('a&bogus;b'))).toEqual({ miss: 'invalid' })
    expect(passphraseInProfile('not xml at all')).toEqual({ miss: 'missing' })
  })
})

describe('profile files', () => {
  it('reads the newest profile that holds a valid passphrase', () => {
    const root = channel({ older: profile('old-pass'), newer: profile(null) })
    expect(profileFiles(root).map((f) => f.split(path.sep).at(-4))).toEqual(['newer', 'older'])
    expect(readProfilePassphrase(root)).toMatchObject({ passphrase: 'old-pass' })
    const both = channel({ older: profile('old-pass'), newer: profile('new-pass') })
    expect(readProfilePassphrase(both)).toMatchObject({ passphrase: 'new-pass' })
  })
  it('matches the folder names in any case', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bca-live-'))
    dirs.push(root)
    const dir = path.join(root, 'user', 'client', '0', 'profiles', 'Default')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'Attributes.xml'), profile('any-case'))
    expect(readProfilePassphrase(root)).toMatchObject({ passphrase: 'any-case' })
  })
  it('says why there is none', () => {
    expect(readProfilePassphrase(null)).toEqual({ miss: 'no-profile' })
    expect(readProfilePassphrase(path.join(os.tmpdir(), 'bca-no-such-folder'))).toEqual({ miss: 'no-profile' })
    expect(readProfilePassphrase(channel({ a: profile(null) }))).toEqual({ miss: 'missing' })
    expect(readProfilePassphrase(channel({ a: profile('naïve') }))).toEqual({ miss: 'invalid' })
  })
  it('takes the channel folder from the Game.log path', () => {
    expect(channelRootOf(path.join('C:', 'Games', 'StarCitizen', 'LIVE', 'Game.log'))).toBe(path.join('C:', 'Games', 'StarCitizen', 'LIVE'))
    expect(channelRootOf(null)).toBeNull()
  })
})

describe('createPassphraseSource', () => {
  it('prefers the pasted passphrase, then the profile, and reports where it came from', () => {
    let manual: string | null = 'pasted'
    let found = true
    const source = createPassphraseSource({
      manual: () => manual,
      channelRoot: () => 'LIVE',
      read: () => (found ? { passphrase: 'from-profile', file: 'f' } : { miss: 'missing' })
    })
    expect(source.current()).toBe('pasted')
    expect(source.view()).toEqual({ source: 'manual', profileMiss: null })
    manual = null
    expect(source.current()).toBe('from-profile')
    expect(source.view()).toEqual({ source: 'profile', profileMiss: null })
    found = false
    expect(source.current()).toBeNull()
    expect(source.view()).toEqual({ source: 'none', profileMiss: 'missing' })
  })
})
