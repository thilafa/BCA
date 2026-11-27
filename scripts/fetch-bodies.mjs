// Build-time: derive data/reference/bodies.json (star, planets, moons, jump points in the in-game frame)
// from starmap.space object containers. Run manually (`node scripts/fetch-bodies.mjs [--refresh]`); the
// app ships only the derived JSON and never calls the API.
//
// One request per system, neutral User-Agent (the API rejects bot/curl/wget agents), cached in .cache/.
// Needs Node 22.18+ (native TypeScript type stripping; Node 24 is what the project uses).
// Imports the TypeScript core directly (Node strips the types); bodies.ts uses erasable syntax only.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildBodies, FRAME_PASS_RATE } from '../src/core/data/bodies.ts'
import { normalizeLocations } from '../src/core/data/reference.ts'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CACHE = join(ROOT, '.cache')
const REF = join(ROOT, 'data', 'reference')
const ENDPOINT = 'https://starmap.space/api/v4/oc/index.php'
const SYSTEMS = ['Stanton', 'Pyro', 'Nyx']
const refresh = process.argv.includes('--refresh')

async function loadSystem(system) {
  const file = join(CACHE, `oc-${system}.json`)
  if (refresh || !existsSync(file)) {
    mkdirSync(CACHE, { recursive: true })
    console.log(`fetching ${system} ...`)
    const res = await fetch(`${ENDPOINT}?system=${system}`, { headers: { 'User-Agent': 'BCA-data-script' }, signal: AbortSignal.timeout(30_000) })
    if (!res.ok) throw new Error(`${system}: HTTP ${res.status}`)
    const data = await res.json()
    if (!Array.isArray(data)) throw new Error(`${system}: unexpected response ${JSON.stringify(data).slice(0, 200)}`)
    writeFileSync(file, JSON.stringify({ fetchedAt: new Date().toISOString().slice(0, 10), rows: data }))
    await new Promise((r) => setTimeout(r, 2000))
  }
  const cached = JSON.parse(readFileSync(file, 'utf8'))
  if (Array.isArray(cached)) {
    // a bare array from an earlier manual fetch: its date is the file date, stored once so it survives copying
    const wrapped = { fetchedAt: statSync(file).mtime.toISOString().slice(0, 10), rows: cached }
    writeFileSync(file, JSON.stringify(wrapped))
    return wrapped
  }
  return cached
}

const raw = []
let fetchedAt = ''
for (const s of SYSTEMS) {
  const r = await loadSystem(s)
  raw.push(...r.rows)
  if (r.fetchedAt > fetchedAt) fetchedAt = r.fetchedAt
}
const parents = JSON.parse(readFileSync(join(REF, 'body-parents.json'), 'utf8'))
const allLocations = normalizeLocations(JSON.parse(readFileSync(join(REF, 'locations.json'), 'utf8')).locations)

// UEX location records that disagree with the source for reasons that are not the frame, found by inspecting
// the first run (all other Stanton bodies agree to within one body radius):
//  - Paradise Cove is labelled Lyria but sits on Wala; Jumptown is labelled Crusader but sits on Daymar;
//  - every outpost UEX puts on microTech's moons Calliope, Clio and Euterpe lies at the point mirror (through
//    microTech) of where the source has the moon, and Raven's Roost (labelled Calliope) sits on microTech itself.
// They are left out of the frame check and the fallback fit only; locations.json itself is untouched.
const UEX_MISLABELLED = new Set(['Paradise Cove', 'Jumptown', "Raven's Roost"])
const UEX_MIRRORED_BODIES = new Set(['Calliope', 'Clio', 'Euterpe'])
const locations = allLocations.filter(
  (l) => !(l.system === 'stanton' && (UEX_MISLABELLED.has(l.name) || UEX_MIRRORED_BODIES.has(l.body ?? '')))
)
console.log(`frame check ignores ${allLocations.length - locations.length} UEX records (see comment in the script)`)

const { bodies, reports } = buildBodies(raw, parents, locations)

let failed = false
for (const r of reports) {
  const pct = r.passRate === null ? 'n/a (no located outposts)' : `${(r.passRate * 100).toFixed(0)}% (${r.passed}/${r.checked})`
  console.log(`${r.system}: ${r.fromSource} from source, ${r.fallback} fallback, frame check ${pct}, transform ${JSON.stringify(r.transform)}`)
  for (const name of r.omitted) console.warn(`  WARNING: ${r.system} ${name} is not in the source and has too few outposts to fit; omitted`)
  if (r.passRate !== null && r.passRate < FRAME_PASS_RATE) {
    console.error(`  FAIL: ${r.system} frame check below ${FRAME_PASS_RATE * 100}% even after trying axis permutations`)
    failed = true
  }
}
if (failed) process.exit(1)

const header = {
  provider: 'starmap.space',
  endpoint: `${ENDPOINT}?system=<Stanton|Pyro|Nyx>`,
  data: 'object containers (XCoord/YCoord/ZCoord and BodyRadius, metres); parents from body-parents.json',
  fetchedAt,
  star: 'pinned to the system origin; the source star row for Stanton is offset',
  axisTransform: Object.fromEntries(reports.map((r) => [r.system, r.transform])),
  frameCheck: Object.fromEntries(
    reports.map((r) => [r.system, r.passRate === null ? 'no located outposts' : `${r.passed}/${r.checked}`])
  )
}
writeFileSync(join(REF, 'bodies.json'), JSON.stringify({ source: header, bodies }, null, 2) + '\n')
console.log(`wrote data/reference/bodies.json (${bodies.length} bodies)`)
