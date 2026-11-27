// Scans every blob reachable from ANY ref (all branches, tags, stash) for things that must never be public:
// API keys, private keys, .env files, raw Game.log content, committed screenshots, and a list of forbidden
// strings (the owner's handle/ids) read from an UNTRACKED file that is never committed.
// A finding prints the path, commit, rule and a masked preview only; the matched secret/identifier is never shown.
//
// Usage: node scripts/check-public-ready.mjs [forbidden-strings file] [--repo <dir>]
//   forbidden file: one string per line, blank lines and lines starting with # ignored. Omit it for an empty list.
//   exit code 0 = clean, 1 = findings, 2 = bad usage.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const LOG_FIXTURE_DIR = 'tests/fixtures/logs/'
const GAME_LOG_LINE = /^<\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z> \[Notice\]/gm
const GAME_LOG_MIN_LINES = 5
const IMAGE_EXT = /\.(png|jpe?g|webp)$/i
// owner screenshots must never be committed: only these images are allowed
const IMAGE_ALLOWLIST = [/^tests\/fixtures\/ocr\/contract-sample\.png$/, /^docs\/design\/mockups\//, /^src\/client\/public\/icon-\d+\.png$/]

// Real Anthropic keys are 100+ chars; the 20-31 char fakes in tests stay below the 40-char floor
const TEXT_RULES = [
  { rule: 'anthropic-key', re: /sk-ant-[A-Za-z0-9_-]{40,}/g },
  { rule: 'openai-key', re: /\bsk-(?!ant-)(?:proj-)?[A-Za-z0-9_-]{40,}/g },
  { rule: 'aws-key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { rule: 'private-key', re: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g }
]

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
  for (const { rule, re } of TEXT_RULES) {
    for (const m of text.matchAll(re)) found.push({ rule, preview: mask(m[0]) })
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

const git = (repo, args, input) =>
  execFileSync('git', ['-C', repo, ...args], { input, maxBuffer: 1 << 30 })

// blob sha -> every { path, commit } it appears at (added or modified), across all refs
function collectBlobs(repo) {
  const log = git(repo, ['log', '--all', '--root', '-r', '--no-renames', '--raw', '--no-abbrev', '--format=commit %H']).toString('utf8')
  const blobs = new Map()
  let commit = ''
  for (const line of log.split('\n')) {
    if (line.startsWith('commit ')) commit = line.slice(7)
    else if (line.startsWith(':')) {
      const [meta, path] = line.split('\t')
      const [, , , newSha, status] = meta.split(' ')
      if (status === 'D' || /^0+$/.test(newSha)) continue
      const at = blobs.get(newSha) ?? []
      at.push({ path, commit })
      blobs.set(newSha, at)
    }
  }
  return blobs
}

export function scanHistory(repo, forbidden = []) {
  const blobs = collectBlobs(repo)
  const shas = [...blobs.keys()]
  const out = git(repo, ['cat-file', '--batch'], shas.join('\n') + '\n')
  const findings = []
  let pos = 0
  for (const sha of shas) {
    const eol = out.indexOf(10, pos)
    const [, , size] = out.toString('latin1', pos, eol).split(' ')
    const body = out.subarray(eol + 1, eol + 1 + Number(size))
    pos = eol + 1 + Number(size) + 1
    const text = body.includes(0) ? null : body.toString('utf8')
    for (const { path, commit } of blobs.get(sha)) {
      const hits = [...checkPath(path), ...(text === null ? [] : scanText(path, text, forbidden))]
      for (const h of hits) findings.push({ ...h, path, commit })
    }
  }
  return findings
}

function main(argv) {
  let repo = '.'
  let forbiddenFile
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo') repo = argv[++i]
    else forbiddenFile = argv[i]
  }
  if (repo === undefined) {
    console.error('usage: node scripts/check-public-ready.mjs [forbidden-strings file] [--repo <dir>]')
    return 2
  }
  const forbidden = forbiddenFile ? parseForbidden(readFileSync(forbiddenFile, 'utf8')) : []
  const findings = scanHistory(repo, forbidden)
  for (const f of findings) console.log(`FOUND ${f.rule}: ${f.path} @ ${f.commit.slice(0, 10)}  ${f.preview}`)
  console.log(`${findings.length} finding(s) across all refs (${forbidden.length} forbidden string(s) checked)`)
  return findings.length ? 1 : 0
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2))
