// Data-refresh time: derive data/reference/ship-speeds.json (per-ship SCM, boosted and NAV speeds keyed by the
// game's class name) from the Star Citizen Wiki API vehicle index. Run manually
// (`npm run fetch:ship-speeds` or `node scripts/fetch-ship-speeds.mjs [--refresh]`); the app ships only the derived
// JSON and never calls the API. Terms: THIRD_PARTY_NOTICES.md, "Ship flight data".
//
// Pages of 50 (the API caps page[size] at 50 in practice) up to the API's `meta.last_page` (kept in the cache) or an
// empty page, never past MAX_PAGES; 1 s between requests, neutral User-Agent, raw pages cached in .cache/. Only the
// index route: the show route lacks class_name and boost_forward.
// Needs Node 22.18+ (native TypeScript type stripping; Node 24 is what the project uses).
// Imports the TypeScript core directly (Node strips the types); shipSpeeds.ts uses erasable syntax only.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { toShipSpeeds } from '../src/core/data/shipSpeeds.ts'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CACHE = join(ROOT, '.cache')
const REF = join(ROOT, 'data', 'reference')
const ENDPOINT = 'https://api.star-citizen.wiki/api/v2/vehicles'
const PAGE_SIZE = 50
/** a safety net for an API that never ends its pages: a few hundred vehicles exist, not 2 500 */
const MAX_PAGES = 50
const refresh = process.argv.includes('--refresh')

async function loadPage(number) {
  const file = join(CACHE, `wiki-vehicles-p${number}.json`)
  if (refresh || !existsSync(file)) {
    mkdirSync(CACHE, { recursive: true })
    console.log(`fetching page ${number} ...`)
    const url = `${ENDPOINT}?page[size]=${PAGE_SIZE}&page[number]=${number}`
    const res = await fetch(url, { headers: { 'User-Agent': 'BCA-data-script', Accept: 'application/json' }, signal: AbortSignal.timeout(30_000) })
    if (!res.ok) throw new Error(`page ${number}: HTTP ${res.status}`)
    const data = await res.json()
    if (!Array.isArray(data?.data)) throw new Error(`page ${number}: unexpected response ${JSON.stringify(data).slice(0, 200)}`)
    const lastPage = Number.isInteger(data.meta?.last_page) ? data.meta.last_page : null
    writeFileSync(file, JSON.stringify({ fetchedAt: new Date().toISOString().slice(0, 10), lastPage, rows: data.data }))
    await new Promise((r) => setTimeout(r, 1000))
  }
  return JSON.parse(readFileSync(file, 'utf8'))
}

const rows = []
let fetchedAt = ''
// the pages end at the API's last_page, else at an empty page; past MAX_PAGES without either, nothing is written
let ended = false
for (let page = 1; page <= MAX_PAGES && !ended; page++) {
  // a cache written before lastPage was kept has none: that page set ends on the empty page, as before
  const { rows: pageRows, fetchedAt: date, lastPage = null } = await loadPage(page)
  if (pageRows.length === 0) {
    ended = true
    break
  }
  rows.push(...pageRows)
  if (date > fetchedAt) fetchedAt = date
  ended = lastPage !== null && page >= lastPage
}
if (!ended) throw new Error(`the API did not end its pages within ${MAX_PAGES}; nothing written`)

const ships = toShipSpeeds(rows)
if (ships.length === 0) throw new Error('no usable ship rows')

// provenance: the game version most of the kept rows carry
const keptClasses = new Set(ships.map((s) => s.className.toLowerCase()))
const versions = new Map()
for (const r of rows) {
  if (typeof r?.class_name !== 'string' || !keptClasses.has(r.class_name.trim().toLowerCase()) || typeof r.version !== 'string') continue
  versions.set(r.version, (versions.get(r.version) ?? 0) + 1)
}
const version = [...versions.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'unknown'
if (versions.size > 1) {
  const counts = [...versions.entries()].map(([v, n]) => `${v} (${n})`).join(', ')
  console.warn(`warning: the kept rows carry ${versions.size} game versions: ${counts}; the cache mixes fetches, run with --refresh`)
}

const out = {
  source: `Star Citizen Wiki API, ${ENDPOINT} (index; credit api.star-citizen.wiki; non-commercial use)`,
  version,
  fetchedAt,
  ships
}
writeFileSync(join(REF, 'ship-speeds.json'), JSON.stringify(out, null, 2) + '\n')
console.log(`wrote data/reference/ship-speeds.json (${ships.length} ships of ${rows.length} rows, game version ${version}, fetched ${fetchedAt})`)
