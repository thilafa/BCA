// Usage: node scripts/extract-log-fixtures.mjs <logDir|logFile>... <outDir>
// Copies only the Game.log lines the parser understands, anonymizes player identifiers with
// stable fake values, and writes one fixture per source file that has contract lines.
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

const KEEP = [
  /<AccountLoginCharacterStatus_Character>.*\bgeid \d+\b.*\bname \S+/,
  /CreateMarker.*missionId \[[^\]]+\].*generator name \[[^\]]+\].*contract \[[^\]]+\]/,
  /Added notification "(?:Contract Accepted|New Objective|Contract Complete|Awarded)/,
  /<EndMission>.*MissionId\[[^\]]+\].*CompletionType\[\w+\]/,
  /<MissionShared>.*ownerId\[[^\]]+\].*missionId\[[^\]]+\]/,
  /<Player(?:Joined|Left)>.*mission_id\s+[0-9a-f-]+\s+-\s+player_id\s+\d+/
]

// Pass-1 collectors: every player identifier shape found in a kept line.
const NUMERIC_ID = [/\bgeid (\d+)/g, /\baccountId (\d+)/g, /\bplayer_id (\d+)/g, /\bownerId\[(\d+)\]/g, /\bPlayerId\[(\d+)\]/g]
const HANDLE = [/<AccountLoginCharacterStatus_Character>.*\bname (\S+)/g, /\bPlayer\[([^\]]*)\]/g]

const args = process.argv.slice(2)
if (args.length < 2) {
  console.error('usage: extract-log-fixtures.mjs <logDir|logFile>... <outDir>')
  process.exit(1)
}
const outDir = args.pop()
const sources = args.flatMap((p) =>
  statSync(p).isDirectory()
    ? readdirSync(p).filter((f) => f.endsWith('.log')).sort().map((f) => join(p, f))
    : [p]
)

const kept = sources.map((file) => ({
  file,
  lines: readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => KEEP.some((re) => re.test(l)))
}))

const numeric = new Map()
const handles = new Map()
for (const { lines } of kept) {
  for (const line of lines) {
    for (const re of NUMERIC_ID) for (const m of line.matchAll(re)) if (!numeric.has(m[1])) numeric.set(m[1], String(1000001 + numeric.size))
    for (const re of HANDLE) for (const m of line.matchAll(re)) if (m[1] && !handles.has(m[1])) handles.set(m[1], `PILOT_${handles.size + 1}`)
  }
}
// longest first so one identifier never clobbers part of another
const replacements = [...numeric, ...handles].sort((a, b) => b[0].length - a[0].length)

const anonymize = (line) => {
  let out = line.replace(/\b(createdAt|updatedAt) \d+/g, '$1 0')
  for (const [from, to] of replacements) out = out.split(from).join(to)
  return out
}

mkdirSync(outDir, { recursive: true })
let n = 0
for (const { file, lines } of kept) {
  if (!lines.some((l) => /Contract Accepted/.test(l))) continue
  n += 1
  const name = `run-${String(n).padStart(2, '0')}.log`
  writeFileSync(join(outDir, name), lines.map(anonymize).join('\n') + '\n')
  console.log(`${name}\t${lines.length} lines\t(source ${basename(file) === 'Game.log' ? 'Game.log' : 'backup'})`)
}
