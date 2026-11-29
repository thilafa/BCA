// Scans every blob reachable from ANY ref (all branches, tags, stash) for things that must never be public:
// API keys, private keys, .env files, raw Game.log content, committed screenshots, and a list of forbidden
// strings (the owner's handle/ids) read from an UNTRACKED file that is never committed.
// A finding prints the path, commit, rule and a masked preview only; the matched secret/identifier is never shown.
//
// Usage: node scripts/check-public-ready.mjs [forbidden-strings file] [--repo <dir>]
//   forbidden file: one string per line, blank lines and lines starting with # ignored. Omit it for an empty list.
//   exit code 0 = clean, 1 = findings, 2 = scanner error (bad usage, unreadable/empty list, missing object, oversized blob).
//   Also scans commit messages, author names/emails and ref names. Binary blobs are searched as raw bytes (utf8, latin1,
//   utf16) without the Game.log-shape check; their count is printed.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

class ScannerError extends Error {}
const MAX_BLOB_BYTES = 200 * 1024 * 1024
const CHUNK_BYTES = 256 * 1024 * 1024

const LOG_FIXTURE_DIR = 'tests/fixtures/logs/'
const GAME_LOG_LINE = /^<\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z> \[(?:Notice|Warn|Warning|Error)\]/gm
const GAME_LOG_MIN_LINES = 5
const IMAGE_EXT = /\.(png|jpe?g|webp)$/i
// owner screenshots must never be committed: only these images are allowed
// docs/images/readme holds README screenshots of the app with made-up contracts only, never game screenshots
const IMAGE_ALLOWLIST = [
  /^tests\/fixtures\/ocr\/contract-sample\.png$/,
  /^docs\/design\/mockups\//,
  /^docs\/images\/readme\/[^/]+\.(png|webp)$/,
  /^src\/client\/public\/icon-\d+\.png$/
]

// a private key's base64 body is far longer than one 64-char PEM line; a bare header (as tests name it) has none
const PEM_BODY_MIN = 64
// Real Anthropic keys are 100+ chars; the 20-31 char fakes in tests stay below the 40-char floor
const TEXT_RULES = [
  { rule: 'anthropic-key', re: /sk-ant-[A-Za-z0-9_-]{40,}/g },
  { rule: 'openai-key', re: /\bsk-(?!ant-)(?:proj-)?[A-Za-z0-9_-]{40,}/g },
  { rule: 'aws-key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  // a whole key block: the header, a body and the matching footer, with real or JSON-escaped (\n) line breaks.
  // The header alone, as tests and docs name it, is not a key: the body must hold 64+ base64 chars
  { rule: 'private-key', re: /-----BEGIN ((?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?)-----((?:[A-Za-z0-9+/=\s,:-]|\\[rn])*?)-----END \1-----/g, accept: (m) => isKeyBody(m[2]) }
]

/** A PEM body: optional RFC 1421 header lines (Proc-Type, DEK-Info), then base64 only, at least PEM_BODY_MIN chars. */
function isKeyBody(body) {
  const base64 = body
    .replace(/\\[rn]/g, '\n')
    .split(/\r?\n/)
    .filter((line) => !/^[A-Za-z-]+: /.test(line.trim()))
    .join('')
    .replace(/\s/g, '')
  return base64.length >= PEM_BODY_MIN && /^[A-Za-z0-9+/]+=*$/.test(base64)
}

const mask = (s) => `${s.slice(0, 4)}...(${s.length} chars)`

export function parseForbidden(text) {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
}

export function checkPath(path) {
  const found = []
  const name = path.split('/').pop() ?? path
  if (/^\.env(\..+)?$/.test(name) && !/\.(example|sample|template)$/.test(name)) {
    found.push({ rule: 'env-file', preview: name })
  }
  if (IMAGE_EXT.test(path) && !IMAGE_ALLOWLIST.some((re) => re.test(path))) {
    found.push({ rule: 'image-file', preview: name })
  }
  return found
}

export function scanText(path, text, forbidden = []) {
  const found = []
  for (const { rule, re, accept } of TEXT_RULES) {
    for (const m of text.matchAll(re)) if (!accept || accept(m)) found.push({ rule, preview: mask(m[0]) })
  }
  if (!path.startsWith(LOG_FIXTURE_DIR)) {
    const lines = text.match(GAME_LOG_LINE)?.length ?? 0
    if (lines >= GAME_LOG_MIN_LINES) found.push({ rule: 'game-log', preview: `${lines} log-prefixed lines` })
  }
  const lower = text.toLowerCase()
  forbidden.forEach((s, i) => {
    if (s && lower.includes(s.toLowerCase())) found.push({ rule: 'forbidden-string', preview: `entry #${i + 1} (${s.length} chars)` })
  })
  return found
}

const git = (repo, args, input) => {
  try {
    return execFileSync('git', ['-C', repo, ...args], { input, maxBuffer: 1 << 30, stdio: ['pipe', 'pipe', 'pipe'] })
  } catch (e) {
    throw new ScannerError(`git ${args[0]} failed: ${String(e.stderr || e.message).trim().split('\n')[0]}`)
  }
}

// forbidden-list file text: honours BOMs (UTF-16 from Windows PowerShell 5.1); refuses an empty or garbled list
export function decodeForbiddenFile(buf) {
  let text
  if (buf[0] === 0xff && buf[1] === 0xfe) text = buf.subarray(2).toString('utf16le')
  else if (buf[0] === 0xfe && buf[1] === 0xff) text = Buffer.from(buf.subarray(2)).swap16().toString('utf16le')
  else if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) text = buf.subarray(3).toString('utf8')
  else text = buf.toString('utf8')
  if (text.includes('\0') || text.includes('�')) throw new ScannerError('forbidden-strings file is not valid UTF-8/UTF-16 text')
  if (!parseForbidden(text).length) throw new ScannerError('forbidden-strings file has no entries (omit the argument to run pattern checks only)')
  return text
}

// every reading a blob could have: UTF-16 text (BOM) is decoded, NUL-bearing blobs are searched in all encodings
function decodings(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return { texts: [buf.subarray(2).toString('utf16le')], binary: false }
  if (buf[0] === 0xfe && buf[1] === 0xff) return { texts: [Buffer.from(buf.subarray(2)).swap16().toString('utf16le')], binary: false }
  if (!buf.includes(0)) return { texts: [buf.toString('utf8')], binary: false }
  const even = buf.subarray(0, buf.length - (buf.length % 2))
  return {
    binary: true,
    texts: [
      buf.toString('utf8'),
      buf.toString('latin1'),
      buf.toString('utf16le'),
      buf.subarray(1).toString('utf16le'),
      Buffer.from(even).swap16().toString('utf16le')
    ]
  }
}

function dedupe(findings) {
  const seen = new Set()
  return findings.filter((f) => !seen.has(f.rule + f.preview) && seen.add(f.rule + f.preview))
}

// oldest commit that introduced the blob (merge diffs included, so stash and merge-only content resolves)
function firstCommit(repo, sha) {
  const out = git(repo, ['log', '--all', '-m', '--format=%H', `--find-object=${sha}`]).toString('utf8').trim().split('\n')
  return out[out.length - 1] || 'unknown'
}

export function scanHistory(repo, forbidden = []) {
  const stats = { blobs: 0, binary: 0 }
  // rev-list --objects lists a blob under its FIRST path only, so it is just the object set (and a fallback path);
  // every path a blob has in any commit tree comes from ls-tree below
  const pathsBySha = new Map()
  const addPath = (sha, path) => {
    const at = pathsBySha.get(sha) ?? new Set()
    at.add(path)
    pathsBySha.set(sha, at)
  }
  for (const line of git(repo, ['rev-list', '--objects', '--all']).toString('utf8').split('\n')) {
    const sp = line.indexOf(' ')
    if (sp < 0) continue // a commit: no path
    addPath(line.slice(0, sp), line.slice(sp + 1))
  }
  // every distinct root tree of every commit on every ref (stash and merges included)
  const roots = new Set()
  for (const l of git(repo, ['rev-list', '--all', '--format=%H %T']).toString('utf8').split('\n')) {
    const m = /^([0-9a-f]{40,64}) ([0-9a-f]{40,64})$/.exec(l)
    if (m) roots.add(m[2])
  }
  for (const root of roots) {
    for (const ent of git(repo, ['ls-tree', '-r', '-z', '--full-tree', root]).toString('utf8').split('\0')) {
      const m = /^\d+ (\w+) ([0-9a-f]+)\t([\s\S]*)$/.exec(ent)
      if (m && m[1] === 'blob') addPath(m[2], m[3]) // gitlinks (type commit) are skipped
    }
  }
  const check = git(repo, ['cat-file', '--batch-check'], [...pathsBySha.keys()].join('\n') + '\n').toString('utf8').split('\n')
  const blobs = []
  for (const line of check) {
    if (!line) continue
    const [sha, type, size] = line.split(' ')
    if (type === 'missing') throw new ScannerError(`object ${sha} is missing (shallow or partial clone?): history cannot be fully scanned`)
    if (type !== 'blob') continue // trees; gitlinks (submodules) are never walked by rev-list
    if (Number(size) > MAX_BLOB_BYTES) throw new ScannerError(`blob ${sha} (${[...pathsBySha.get(sha)][0]}) is ${size} bytes, over the ${MAX_BLOB_BYTES} byte scan cap`)
    blobs.push({ sha, size: Number(size) })
  }
  const findings = []
  const add = (sha, path, hits) => {
    if (!hits.length) return
    const commit = firstCommit(repo, sha)
    for (const h of dedupe(hits)) findings.push({ ...h, path, commit })
  }
  for (let i = 0; i < blobs.length; ) {
    const chunk = []
    for (let bytes = 0; i < blobs.length && (!chunk.length || bytes + blobs[i].size <= CHUNK_BYTES); i++) {
      chunk.push(blobs[i])
      bytes += blobs[i].size
    }
    const out = git(repo, ['cat-file', '--batch'], chunk.map((b) => b.sha).join('\n') + '\n')
    let pos = 0
    for (const { sha } of chunk) {
      const eol = out.indexOf(10, pos)
      const [gotSha, type, size] = out.toString('latin1', pos, eol).split(' ')
      if (gotSha !== sha || type !== 'blob' || !Number.isFinite(Number(size))) throw new ScannerError(`unexpected cat-file output for ${sha}`)
      const body = out.subarray(eol + 1, eol + 1 + Number(size))
      pos = eol + 1 + Number(size) + 1
      stats.blobs++
      const { texts, binary } = decodings(body)
      if (binary) stats.binary++
      for (const path of pathsBySha.get(sha)) {
        const hits = checkPath(path)
        for (const t of texts) hits.push(...scanText(path, t, forbidden).filter((f) => !(binary && f.rule === 'game-log')))
        add(sha, path, hits)
      }
    }
    if (pos !== out.length) throw new ScannerError('cat-file output was not fully consumed')
  }
  // commit messages, author/committer names and emails, ref names and tag annotations are public too
  const meta = git(repo, ['log', '--all', '-m', '--format=%x00%H%n%an%n%ae%n%cn%n%ce%n%B']).toString('utf8').split('\0').slice(1)
  for (const entry of meta) {
    const nl = entry.indexOf('\n')
    for (const h of dedupe(scanText('(commit metadata)', entry.slice(nl + 1), forbidden))) {
      findings.push({ ...h, path: '(commit metadata)', commit: entry.slice(0, nl) })
    }
  }
  const refs = git(repo, ['for-each-ref', '--format=%(refname)%0a%(taggername)%0a%(taggeremail)%0a%(contents)%00']).toString('utf8').split('\0')
  for (const r of refs) {
    const name = r.trim().split('\n')[0]
    if (!name) continue
    for (const h of dedupe(scanText('(ref)', r, forbidden))) findings.push({ ...h, path: '(ref)', commit: name })
  }
  return Object.assign(findings, { stats })
}

function main(argv) {
  let repo = '.'
  let forbiddenFile
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo') {
      repo = argv[++i]
      if (!repo) throw new ScannerError('--repo needs a directory')
    } else forbiddenFile = argv[i]
  }
  let forbidden = []
  if (forbiddenFile) {
    let buf
    try {
      buf = readFileSync(forbiddenFile)
    } catch {
      throw new ScannerError('cannot read the forbidden-strings file')
    }
    forbidden = parseForbidden(decodeForbiddenFile(buf))
  }
  const findings = scanHistory(repo, forbidden)
  for (const f of findings) console.log(`FOUND ${f.rule}: ${f.path} @ ${f.commit.slice(0, 10)}  ${f.preview}`)
  const { blobs, binary } = findings.stats
  console.log(`${findings.length} finding(s) across all refs (${blobs} blobs, ${binary} binary scanned as raw bytes only, ${forbidden.length} forbidden string(s) checked)`)
  return findings.length ? 1 : 0
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (e) {
    console.error(`scanner error: ${e instanceof ScannerError ? e.message : e}`)
    process.exitCode = 2
  }
}
