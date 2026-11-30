// Writes the `models` map (BCA ship name -> FleetYards slug) of data/reference/holo-calibration.json from a dev
// manifest of FleetYards holoLite models (default .cache/holo/manifest.json, git-ignored: { ships: { <BCA ship
// name>: { slug } } }, made by a scratch script that looked each ship up on the FleetYards API). Offline: no
// network here, and no model file is read or committed. Only ships in data/reference/ships.json are kept.
//   node scripts/gen-holo-models.mjs [path-to-manifest.json]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MANIFEST = path.resolve(ROOT, process.argv[2] ?? '.cache/holo/manifest.json')
const OUT = path.join(ROOT, 'data/reference/holo-calibration.json')
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const roster = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, 'data/reference/ships.json'), 'utf8')).ships.map((s) => s.name))
const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))
const models = {}
for (const name of Object.keys(manifest.ships).sort()) {
  const slug = manifest.ships[name]?.slug
  if (roster.has(name) && typeof slug === 'string' && SLUG.test(slug)) models[name] = slug
}
const file = JSON.parse(fs.readFileSync(OUT, 'utf8'))
file.models = models
// leaf arrays and objects on one line, as the hand-written entries are
const compact = (json) =>
  json
    .replace(/\[\s+([^[\]{}]*?)\s+\]/g, (_m, inner) => `[${inner.split(/,\s+/).join(', ')}]`)
    .replace(/\{\s+("[^{}[\]]*?)\s+\}/g, (_m, inner) => `{ ${inner.split(/,\s+/).join(', ')} }`)
const ships = compact(JSON.stringify(file.ships, null, 2)).replace(/\n/g, '\n  ')
// the models map: one ship per line
const lines = Object.entries(models).map(([name, slug]) => `    ${JSON.stringify(name)}: ${JSON.stringify(slug)}`)
fs.writeFileSync(OUT, `{\n  "source": ${JSON.stringify(file.source)},\n  "ships": ${ships},\n  "models": {\n${lines.join(',\n')}\n  }\n}\n`)
console.log(`${Object.keys(models).length} ship models written to ${path.relative(ROOT, OUT)}`)
