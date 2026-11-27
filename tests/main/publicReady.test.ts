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

  it('flags private key blocks', () => {
    expect(rules('k.txt', '-----BEGIN ' + 'RSA PRIVATE KEY-----\nabc')).toEqual(['private-key'])
    expect(rules('k.txt', '-----BEGIN ' + 'PRIVATE KEY-----')).toEqual(['private-key'])
    expect(rules('k.txt', '-----BEGIN ' + 'CERTIFICATE-----')).toEqual([])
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
    expect(checkPath('src/main/a.ts')).toEqual([])
  })
})

describe('CLI over a git history', { timeout: 30_000 }, () => {
  const dirs: string[] = []
  const git = (cwd: string, ...args: string[]) =>
    spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })
  const repo = (files: Record<string, string>) => {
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

  it('passes a clean history with an empty forbidden list', () => {
    const dir = repo({ 'a.txt': 'hello' })
    const empty = join(dir, '..', 'empty-forbidden.txt')
    writeFileSync(empty, '')
    const r = run(dir, empty)
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('0 finding')
    rmSync(empty)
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
})
