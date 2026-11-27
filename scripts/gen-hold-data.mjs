// Adapted from SuperCargo (MIT) — scripts/gen-cargo-grids.mjs
// Builds data/reference/cargo-grids.json from sc-cargo.space (credit Ratjack) with a
// scunpacked datamine fallback. The output ships with the app; run this only to refresh.
//   node scripts/gen-hold-data.mjs [path-to-SuperCargo checkout, default ../SuperCargo-ref]
// Reads <ref>/scripts/data/sccargo-ships.json and datamine-grids.json, plus BCA's
// data/reference/ships.json as the roster. grid-faces.json is copied by hand from
// <ref>/data/uex/grid-faces.json.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const REF = path.resolve(ROOT, process.argv[2] ?? '../SuperCargo-ref')
const ROSTER = path.join(ROOT, 'data/reference/ships.json')
const OUT = path.join(ROOT, 'data/reference/cargo-grids.json')
const SCCARGO = path.join(REF, 'scripts/data/sccargo-ships.json')
const DATAMINE = path.join(REF, 'scripts/data/datamine-grids.json')

const norm = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[.]/g, '')
    .replace(/[-_]/g, ' ')
    .replace(/[()[\]]/g, ' ')
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')

const dimKey = (w, l, h) => [w, l, h].sort((a, b) => a - b).join('x')

const SHIP_EXCLUDE = /\bedition\b|best in show/i
function loadRoster() {
  const ships = JSON.parse(fs.readFileSync(ROSTER, 'utf8')).ships
  const seen = new Set()
  return ships
    .filter((s) => !SHIP_EXCLUDE.test(s.name) && s.name !== 'Drake Golem')
    .filter((s) => (seen.has(s.name) ? false : (seen.add(s.name), true)))
    .map((s) => ({ name: s.name, scu: s.scu }))
}

function buildScIndex(ships) {
  const byKey = new Map()
  for (const sh of ships) {
    const rec = { manu: sh.manufacturer, name: sh.name, data: sh.data }
    for (const k of [norm(`${sh.manufacturer} ${sh.name}`), norm(sh.name)]) {
      if (!byKey.has(k)) byKey.set(k, rec)
    }
  }
  return byKey
}

// roster name to sc-cargo [manufacturer, name]
const ALIAS = {
  'Argo MPUV Cargo': ['Argo', 'MPUV-C'],
  'Argo MPUV Tractor': ['Argo', 'MPUV-T'],
  'Crusader A2 Hercules Starlifter': ['Crusader', 'A2 Hercules'],
  'Crusader C2 Hercules Starlifter': ['Crusader', 'C2 Hercules'],
  'Crusader M2 Hercules Starlifter': ['Crusader', 'M2 Hercules'],
  'RSI Aurora Mk I CL': ['RSI', 'Aurora CL (Mk I)'],
  'RSI Aurora Mk I SE': ['RSI', 'Aurora CL (Mk I)'], // SE shares CL geometry
  'RSI Aurora Mk I ES': ['RSI', 'Aurora ES (Mk I)'],
  'RSI Aurora Mk I LN': ['RSI', 'Aurora LN (Mk I)'],
  'RSI Aurora Mk I LX': ['RSI', 'Aurora LX (Mk I)'],
  'RSI Aurora Mk I MR': ['RSI', 'Aurora MR (Mk I)'],
  'RSI Aurora Mk II': ['RSI', 'Aurora (Mk II) [Cargo]'],
  'MISC Starfarer': ['MISC', 'Starfarer Gemini'],
  'RSI Constellation Phoenix Emerald': ['RSI', 'Constellation Phoenix'],
  'Anvil C8X Pisces Expedition': ['Anvil', 'C8X Pisces'],
  'Anvil Carrack Expedition': ['Anvil', 'Carrack'],
  'Aegis Retaliator': ['Aegis', 'Retaliator']
}

function matchSc(scIndex, ship) {
  const a = ALIAS[ship.name]
  if (a) {
    const k = norm(`${a[0]} ${a[1]}`)
    if (scIndex.has(k)) return scIndex.get(k)
  }
  const nn = norm(ship.name)
  if (scIndex.has(nn)) return scIndex.get(nn)
  for (const [k, rec] of scIndex) {
    if (k && nn.endsWith(' ' + k)) return rec
  }
  return null
}

// stale sc-cargo geometry, use datamine
const PREFER_DATAMINE = new Set(['Aegis Hammerhead', 'MISC Hull A'])

// reference-only groups, explicit
const REFERENCE_ONLY_GROUPS = { 'Drake Ironclad': [1] }

const MODULE_OF = {
  'Aegis Retaliator': (_gi, groupScu) => (groupScu === 36 ? 'aegis-retaliator-stern' : 'aegis-retaliator-bow'),
  'RSI Aurora Mk II': (gi) => (gi === 0 ? 'aurora-mkii-cargo' : undefined)
}

// lift pads sc-cargo lacks, reference-only
const lift = (id, name, x, y, z) => ({ id, name, x, y, z, w: 2, l: 2, h: 2, scu: 8, source: 'override', autoLoad: false })
const ADD_GRIDS = {
  'Drake Ironclad': [lift('lift-1', 'Lift 1', -4, 0, 0), lift('lift-2', 'Lift 2', -4, 0, 21)],
  'Drake Ironclad Assault': [lift('lift-1', 'Lift 1', -4, 0, 0), lift('lift-2', 'Lift 2', -4, 0, 8)]
}

function makeNamePicker(dmGrids) {
  const pool = (dmGrids || []).map((g) => ({ key: dimKey(g.w, g.l, g.h), name: g.name, used: false }))
  return (w, l, h) => {
    const hit = pool.find((p) => !p.used && p.key === dimKey(w, l, h))
    if (hit) {
      hit.used = true
      return hit.name
    }
    return null
  }
}

function uniqueIds(grids) {
  const seen = new Map()
  for (const g of grids) {
    const n = (seen.get(g.id) || 0) + 1
    seen.set(g.id, n)
    if (n > 1) g.id = `${g.id}-${n}`
  }
  return grids
}

function fromSccargo(rec, ship, dmGrids) {
  const pickName = makeNamePicker(dmGrids)
  const refGroups = REFERENCE_ONLY_GROUPS[ship.name] || []
  const moduleOf = MODULE_OF[ship.name]
  const grids = []
  rec.data.groups.forEach((grp, gi) => {
    const groupScu = grp.grids.reduce((a, g) => a + g.width * g.height * g.length, 0)
    const gx = grp.x || 0
    const gz = grp.z || 0
    grp.grids.forEach((g, k) => {
      const name = pickName(g.width, g.length, g.height) || `Bay ${gi + 1}${grp.grids.length > 1 ? `.${k + 1}` : ''}`
      const grid = {
        id: slug(name),
        name,
        x: gx + (g.x || 0),
        y: g.y || 0,
        z: gz + (g.z || 0),
        w: g.width,
        l: g.length,
        h: g.height,
        scu: g.width * g.length * g.height,
        group: gi,
        source: 'sccargo'
      }
      if (g.maxSize) grid.maxSize = g.maxSize
      if (refGroups.includes(gi)) grid.autoLoad = false
      const mod = moduleOf && moduleOf(gi, groupScu)
      if (mod) grid.moduleId = mod
      grids.push(grid)
    })
  })
  return grids
}

// datamine has bays only, no positions: lay them out in a row with an aisle between
function fromDatamine(dmGrids) {
  let x = 0
  return dmGrids.map((g, i) => {
    const grid = { id: slug(g.name), name: g.name, x, y: 0, z: 0, w: g.w, l: g.l, h: g.h, scu: g.scu, group: i, source: 'datamine' }
    x += g.w + 1
    return grid
  })
}

function overlaps(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y && a.z < b.z + b.l && a.z + a.l > b.z
}
function countOverlaps(grids) {
  let n = 0
  for (let i = 0; i < grids.length; i++) for (let j = i + 1; j < grids.length; j++) if (overlaps(grids[i], grids[j])) n++
  return n
}

function main() {
  const scShips = JSON.parse(fs.readFileSync(SCCARGO, 'utf8'))
  const datamine = JSON.parse(fs.readFileSync(DATAMINE, 'utf8'))
  const scIndex = buildScIndex(scShips)
  const roster = loadRoster().sort((a, b) => a.name.localeCompare(b.name))

  const ships = {}
  const noGrid = []
  let overlapShips = 0
  for (const ship of roster) {
    const dmGrids = datamine[ship.name]
    const sc = PREFER_DATAMINE.has(ship.name) ? null : matchSc(scIndex, ship)
    let grids
    let layout
    if (sc) {
      grids = fromSccargo(sc, ship, dmGrids)
      layout = 'sccargo'
    } else if (dmGrids) {
      grids = fromDatamine(dmGrids)
      layout = 'datamine'
    } else {
      noGrid.push(ship.name)
      continue
    }
    for (const extra of ADD_GRIDS[ship.name] || []) grids.push({ group: 0, ...extra })
    uniqueIds(grids)
    if (countOverlaps(grids)) overlapShips++
    ships[ship.name] = {
      ship: ship.name,
      baseScu: grids.filter((g) => !g.moduleId).reduce((a, g) => a + g.scu, 0),
      totalScu: grids.reduce((a, g) => a + g.scu, 0),
      loadableScu: grids.filter((g) => g.autoLoad !== false).reduce((a, g) => a + g.scu, 0),
      layout,
      grids
    }
  }

  const out = {
    source: 'sc-cargo.space (Ratjack) with scunpacked datamine fallback, via SuperCargo scripts/gen-cargo-grids.mjs',
    ships
  }
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n')
  console.log(`[hold] wrote ${OUT}: ${Object.keys(ships).length}/${roster.length} ships`)
  if (noGrid.length) console.log(`[hold] no grid data (fallback bay at runtime): ${noGrid.join(', ')}`)
  if (overlapShips) console.log(`[hold] ${overlapShips} ship(s) with overlapping bays (markup may correct them)`)
}

main()
