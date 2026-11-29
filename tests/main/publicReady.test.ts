import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { checkPath, parseForbidden, scanText } from '../../scripts/check-public-ready.mjs'

const ROOT = resolve(import.meta.dirname, '../..')
const SCRIPT = resolve(ROOT, 'scripts/check-public-ready.mjs')
// built at run time so this file itself never contains a key-shaped literal
const realAnthropic = 'sk-ant-' + 'api03-' + 'x'.repeat(95)
const logLine = (i: number) => `<2026-05-14T14:05:${String(i).padStart(2, '0')}.949Z> [Notice] <Something> line ${i}`
const rules = (path: string, text: string, forbidden: string[] = []) => scanText(path, text, forbidden).map((f) => f.rule)
// a synthetic (not a real) key body: three 64-char PEM lines and a short last one
const KEY_BODY = ['MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7', 'A1b2C3d4E5f6G7h8'].join('').padEnd(64, 'x')
const pem = (label: string, headers = '') =>
  ['-----BEGIN ' + label + '-----', headers + KEY_BODY, KEY_BODY.replace(/x/g, 'y'), KEY_BODY.replace(/x/g, 'z'), 'AbCd==', '-----END ' + label + '-----'].join('\n')

describe('scanText', () => {
  it('flags a real-length Anthropic key and masks it', () => {
    const found = scanText('src/a.ts', `const k = '${realAnthropic}'`)
    expect(found.map((f) => f.rule)).toEqual(['anthropic-key'])
    expect(found[0].preview).not.toContain(realAnthropic)
    expect(found[0].preview.length).toBeLessThan(30)
  })

  it('accepts the short fake keys the tests use', () => {
    expect(rules('tests/main/secrets.test.ts', "const KEY = 'sk-ant-api03-ABCDEFGHIJKLMNOP'")).toEqual([])
    expect(rules('tests/x.ts', "store.set('openai', 'sk-openai-1')")).toEqual([])
  })

  it('flags OpenAI-style and AWS keys', () => {
    expect(rules('a.ts', 'sk-' + 'A1b2'.repeat(12))).toEqual(['openai-key'])
    expect(rules('a.ts', 'AKIA' + 'ABCDEFGHIJKLMNOP')).toEqual(['aws-key'])
    expect(rules('a.ts', 'AKIA-short')).toEqual([])
  })

  it('flags private key blocks: a header, a key body and the matching footer', () => {
    expect(rules('k.pem', pem('PRIVATE KEY'))).toEqual(['private-key'])
    expect(rules('k.pem', pem('RSA PRIVATE KEY'))).toEqual(['private-key'])
    expect(rules('k.pem', pem('EC PRIVATE KEY').replace(/\n/g, '\r\n'))).toEqual(['private-key'])
    // an RFC 1421 encrypted key carries header lines before its body
    expect(rules('k.pem', pem('RSA PRIVATE KEY', 'Proc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0123456789ABCDEF\n\n'))).toEqual(['private-key'])
    // a key pasted into JSON (a service-account file) has escaped line breaks
    expect(rules('sa.json', `{"private_key": "${pem('PRIVATE KEY').replace(/\n/g, '\\n')}"}`)).toEqual(['private-key'])
    const found = scanText('k.pem', pem('PRIVATE KEY'))
    expect(found[0].preview).not.toContain(KEY_BODY.slice(0, 16))
  })

  it('does not flag a bare header, a short body or an unmatched footer (tests and docs name the header)', () => {
    expect(rules('t.ts', "expect(pem).toMatch(/^-----BEGIN " + "PRIVATE KEY-----/)")).toEqual([])
    expect(rules('k.txt', '-----BEGIN ' + 'PRIVATE KEY-----')).toEqual([])
    expect(rules('k.txt', '-----BEGIN ' + 'RSA PRIVATE KEY-----\nabc\n-----END ' + 'RSA PRIVATE KEY-----')).toEqual([])
    expect(rules('k.txt', pem('RSA PRIVATE KEY').replace('END RSA', 'END EC'))).toEqual([])
    expect(rules('k.txt', pem('CERTIFICATE'))).toEqual([])
  })

  it('counts Warn and Error prefixed lines as log-shaped', () => {
    const log = Array.from({ length: 6 }, (_, i) => logLine(i).replace('[Notice]', i % 2 ? '[Error]' : '[Warn]')).join('\n')
    expect(rules('notes/x.txt', log)).toEqual(['game-log'])
  })

  it('flags raw Game.log content outside tests/fixtures/logs only', () => {
    const log = Array.from({ length: 12 }, (_, i) => logLine(i)).join('\n')
    expect(rules('notes/Game.log', log)).toEqual(['game-log'])
    expect(rules('tests/fixtures/logs/run-01.log', log)).toEqual([])
    expect(rules('docs/a.md', logLine(1) + '\n' + logLine(2))).toEqual([])
  })

  it('flags forbidden strings case-insensitively without printing them', () => {
    const found = scanText('a.md', 'hello SecretHandle99 there', ['secrethandle99'])
    expect(found.map((f) => f.rule)).toEqual(['forbidden-string'])
    expect(found[0].preview).not.toMatch(/secret/i)
    expect(scanText('a.md', 'nothing here', ['secrethandle99'])).toEqual([])
  })

  it('parseForbidden drops blanks and comments', () => {
    expect(parseForbidden('# note\n\n  abc  \r\ndef\n')).toEqual(['abc', 'def'])
    expect(parseForbidden('')).toEqual([])
  })
})

describe('checkPath', () => {
  it('flags .env files except examples', () => {
    expect(checkPath('.env').map((f) => f.rule)).toEqual(['env-file'])
    expect(checkPath('apps/x/.env.local').map((f) => f.rule)).toEqual(['env-file'])
    expect(checkPath('.env.example')).toEqual([])
  })

  it('flags images outside the allowlist', () => {
    expect(checkPath('tests/fixtures/ocr/owner-shot.png').map((f) => f.rule)).toEqual(['image-file'])
    expect(checkPath('tests/fixtures/x.JPG').map((f) => f.rule)).toEqual(['image-file'])
    expect(checkPath('a/b.webp').map((f) => f.rule)).toEqual(['image-file'])
    expect(checkPath('tests/fixtures/ocr/contract-sample.png')).toEqual([])
    expect(checkPath('docs/design/mockups/round-1/a.png')).toEqual([])
    expect(checkPath('docs/images/readme/route.webp')).toEqual([])
    expect(checkPath('docs/images/readme/hold.png')).toEqual([])
    expect(checkPath('docs/images/readme/sub/shot.png').map((f) => f.rule)).toEqual(['image-file'])
    expect(checkPath('docs/images/readme/shot.jpg').map((f) => f.rule)).toEqual(['image-file'])
    expect(checkPath('docs/images/other.png').map((f) => f.rule)).toEqual(['image-file'])
    expect(checkPath('src/main/a.ts')).toEqual([])
  })
})

describe('CLI over a git history', { timeout: 30_000 }, () => {
  const dirs: string[] = []
  const git = (cwd: string, ...args: string[]) =>
    spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })
  const repo = (files: Record<string, string | Buffer>) => {
    const dir = mkdtempSync(join(tmpdir(), 'bca-pubready-'))
    dirs.push(dir)
    git(dir, 'init', '-q')
    for (const [p, c] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, p)), { recursive: true })
      writeFileSync(join(dir, p), c)
    }
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'init')
    return dir
  }
  const run = (dir: string, ...args: string[]) => spawnSync(process.execPath, [SCRIPT, '--repo', dir, ...args], { encoding: 'utf8' })
  afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })))

  it('passes a clean history with no forbidden list', () => {
    const dir = repo({ 'a.txt': 'hello' })
    const r = run(dir)
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('0 finding')
  })

  it('finds a secret in an OLD commit after it was deleted, and never prints it', () => {
    const dir = repo({ 'a.txt': `key ${realAnthropic}`, 'ok.txt': 'x' })
    git(dir, 'rm', '-q', 'a.txt')
    git(dir, 'commit', '-q', '-m', 'remove')
    const forb = join(dir, '..', 'forbidden-test.txt')
    writeFileSync(forb, 'hunter2-handle\n')
    writeFileSync(join(dir, 'b.txt'), 'owner is Hunter2-Handle')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'add b')
    const r = run(dir, forb)
    rmSync(forb)
    expect(r.status).toBe(1)
    const out = r.stdout + r.stderr
    expect(out).toContain('anthropic-key')
    expect(out).toContain('forbidden-string')
    expect(out).toContain('a.txt')
    expect(out).not.toContain(realAnthropic)
    expect(out.toLowerCase()).not.toContain('hunter2')
  })

  it('finds a committed screenshot', () => {
    const dir = repo({ 'tests/fixtures/ocr/owner.png': 'not really a png' })
    const r = run(dir)
    expect(r.status).toBe(1)
    expect(r.stdout + r.stderr).toContain('image-file')
  })

  it('sees images with non-ASCII or spaced paths', () => {
    const dir = repo({ 'shots/café one.png': 'x', 'tests/fixtures/logs/ünï.log': 'fine' })
    const r = run(dir)
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('image-file')
  })

  it('finds content that only exists in a stash', () => {
    const dir = repo({ 'a.txt': 'base' })
    writeFileSync(join(dir, 'a.txt'), 'stashed handleX here')
    git(dir, 'stash')
    const forb = join(dir, '..', 'forbidden-stash.txt')
    writeFileSync(forb, 'handlex\n')
    const r = run(dir, forb)
    rmSync(forb)
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('forbidden-string')
  })

  it('finds forbidden strings in UTF-16 and binary blobs, and counts binaries', () => {
    const dir = repo({
      'u16.txt': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('owner handlex', 'utf16le')]),
      'bin.dat': Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from('xx handlex yy'), Buffer.from([0, 0])])
    })
    const forb = join(dir, '..', 'forbidden-bin.txt')
    writeFileSync(forb, 'handlex\n')
    const r = run(dir, forb)
    rmSync(forb)
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('u16.txt')
    expect(r.stdout).toContain('bin.dat')
    expect(r.stdout).toMatch(/1 binary/)
  })

  it('reads a UTF-16 forbidden list and rejects an empty or garbled one with exit 2', () => {
    const dir = repo({ 'a.txt': 'owner handlex' })
    const u16 = join(dir, '..', 'forbidden-u16.txt')
    writeFileSync(u16, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('handlex\n', 'utf16le')]))
    expect(run(dir, u16).status).toBe(1)
    writeFileSync(u16, Buffer.from([0x00, 0x68, 0x00, 0x61]))
    expect(run(dir, u16).status).toBe(2)
    writeFileSync(u16, '')
    expect(run(dir, u16).status).toBe(2)
    expect(run(dir, join(dir, '..', 'no-such-list.txt')).status).toBe(2)
    rmSync(u16)
  })

  it('matches forbidden strings in commit messages and author names', () => {
    const dir = repo({ 'a.txt': 'x' })
    git(dir, 'commit', '--allow-empty', '-q', '-m', 'fix for HandleX')
    const forb = join(dir, '..', 'forbidden-msg.txt')
    writeFileSync(forb, 'handlex\n')
    const r = run(dir, forb)
    rmSync(forb)
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('commit metadata')
  })

  it('exits 2 outside a git repository', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bca-pubready-nogit-'))
    dirs.push(dir)
    expect(run(dir).status).toBe(2)
  })

  it('applies path rules at every path an identical blob appears at', () => {
    const dir = repo({ 'docs/design/mockups/a.png': 'same bytes', 'shots/b.png': 'same bytes' })
    const r = run(dir)
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('shots/b.png')
  })

  it('applies path rules inside an identical subtree copied elsewhere', () => {
    const dir = repo({ 'docs/design/mockups/r1/a.png': 'same bytes', 'zcopy/r1/a.png': 'same bytes', 'ok/n.txt': 'n' })
    const r = run(dir)
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('zcopy/r1/a.png')
    expect(r.stdout).not.toContain('FOUND image-file: docs/')
  })

  it('ignores gitlinks (submodules) and exits 2 on a missing object', () => {
    const dir = repo({ 'a.txt': 'x' })
    git(dir, 'update-index', '--add', '--cacheinfo', '160000,' + '1'.repeat(40) + ',sub')
    git(dir, 'commit', '-q', '-m', 'gitlink')
    expect(run(dir).status).toBe(0)
    const blob = git(dir, 'rev-parse', 'HEAD:a.txt').stdout.trim()
    git(dir, 'rm', '-q', '-f', '--cached', 'a.txt')
    git(dir, 'commit', '-q', '-m', 'drop')
    rmSync(join(dir, '.git', 'objects', blob.slice(0, 2), blob.slice(2)), { force: true })
    expect(run(dir).status).toBe(2)
  })
})
