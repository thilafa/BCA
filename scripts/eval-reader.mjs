// Offline evaluation of the contract readers on the owner's own labelled captures.
//
//   npm run eval:reader -- --engines claude,paddle --models claude-opus-5-5,claude-haiku-5-5
//
// Options:
//   --engines  claude, openai, paddle (comma separated; default: paddle, which is free and local)
//   --models   models to try: claude-* ones go to the claude engine (default claude-opus-5-5), the others to the
//              openai engine (required for it); paddle has no model
//   --dir      the captures folder (default: %APPDATA%/BCA/captures, where the app stores them)
//
// A capture is "<id>.png" with a hand-written "<id>.label.json" beside it (see the README). Each engine reads
// each labelled capture directly, with no fallback to another engine, so a failure counts against the engine
// that failed. Claude and OpenAI reads cost real money: keys come from ANTHROPIC_API_KEY / OPENAI_API_KEY, and a
// key not scoped to a workspace needs ANTHROPIC_WORKSPACE_ID. Results (totals, then every field of every capture)
// are printed and written to eval-results/<date>.md (git-ignored).
import { existsSync, readdirSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = resolve(fileURLToPath(import.meta.url), '..', '..')
const ENGINES = ['claude', 'openai', 'paddle']
const DEFAULT_CLAUDE_MODEL = 'claude-opus-5-5'
const isClaude = (model) => model.startsWith('claude-')

function parseArgs(argv) {
  const opts = { engines: ['paddle'], models: [], dir: join(process.env.APPDATA ?? '', 'BCA', 'captures') }
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]]
    if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value`)
    if (flag === '--engines') opts.engines = value.split(',').filter(Boolean)
    else if (flag === '--models') opts.models = value.split(',').filter(Boolean)
    else if (flag === '--dir') opts.dir = resolve(value)
    else throw new Error(`unknown option ${flag}`)
  }
  const bad = opts.engines.filter((e) => !ENGINES.includes(e))
  if (bad.length > 0 || opts.engines.length === 0) throw new Error(`--engines takes ${ENGINES.join(', ')}`)
  return opts
}

/** The {engine, model} runs: claude with each claude-* model, openai with each other model, paddle once. */
function plannedRuns({ engines, models }) {
  const runs = []
  for (const engine of engines) {
    if (engine === 'paddle') runs.push({ engine, model: null })
    else if (engine === 'claude') {
      const own = models.filter(isClaude)
      for (const model of own.length > 0 ? own : [DEFAULT_CLAUDE_MODEL]) runs.push({ engine, model })
    } else {
      const own = models.filter((m) => !isClaude(m))
      if (own.length === 0) console.warn('openai skipped: name an OpenAI model in --models')
      for (const model of own) runs.push({ engine, model })
    }
  }
  return runs
}

/** A label's pickups: [{ "location": "<name>" | "locationId": "<id>", "scu": <number> | null }] */
function labelPickups(file, i, pickups, matchLocation, locations) {
  if (!Array.isArray(pickups)) throw new Error(`${file}: objectives.${i}.pickups must be a list`)
  return pickups.map((p, j) => {
    let locationId = p.locationId ?? null
    if (locationId === null && p.location != null) locationId = matchLocation(String(p.location), locations)?.id ?? null
    if (locationId === null) throw new Error(`${file}: objectives.${i}.pickups.${j} needs a known location or locationId`)
    return { locationId, scu: p.scu ?? null }
  })
}

/** The labelled captures: each "<id>.label.json" with its "<id>.png", the label turned into expected fields. */
function loadLabels(dir, matchLocation, locations) {
  if (!existsSync(dir)) throw new Error(`captures folder not found: ${dir}`)
  const out = []
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.label.json')).sort()) {
    const id = file.slice(0, -'.label.json'.length)
    const png = join(dir, `${id}.png`)
    if (!existsSync(png)) throw new Error(`${file} has no ${id}.png beside it`)
    let label
    try {
      label = JSON.parse(readFileSync(join(dir, file), 'utf8'))
    } catch (e) {
      throw new Error(`${file} is not valid JSON: ${e.message}`)
    }
    if (!Array.isArray(label.objectives)) throw new Error(`${file}: "objectives" must be a list`)
    const expected = {
      title: label.title ?? null,
      reward: label.reward ?? null,
      maxBoxSize: label.maxBoxSize ?? null,
      objectives: label.objectives.map((o, i) => {
        let destinationId = o.destinationId ?? null
        if (destinationId === null && o.destination != null) {
          destinationId = matchLocation(String(o.destination), locations)?.id ?? null
          if (destinationId === null) throw new Error(`${file}: objectives.${i}.destination "${o.destination}" is not a known location`)
        }
        const expected = { commodity: o.commodity ?? null, scuTotal: o.scuTotal ?? null, destinationId }
        // optional: the places (and any known amounts) the contract says to collect at
        if (o.pickups !== undefined) expected.pickups = labelPickups(file, i, o.pickups, matchLocation, locations)
        return expected
      })
    }
    out.push({ id, png, expected })
  }
  if (out.length === 0) throw new Error(`no <id>.label.json files in ${dir}`)
  return out
}

const pct = (x) => (x === null ? 'n/a' : `${(x * 100).toFixed(1)}%`)
const ratio = (s, k) => (s.byKind[k].total === 0 ? 'n/a' : `${s.byKind[k].correct}/${s.byKind[k].total}`)
const usd = (x) => `$${x.toFixed(4)}`

/** What the read gave for a scored field, for a miss: the value, or the raw text of a place nothing matched. */
function readValue(fields, path) {
  if (fields === null) return 'read failed'
  const [head, i, field] = path.split('.')
  if (head !== 'objectives') return JSON.stringify(fields[head])
  const o = fields.objectives[Number(i)]
  if (o === undefined) return 'no objective'
  const place = (id, raw) => id ?? (raw === null ? 'null' : `unmatched "${raw}"`)
  if (field === 'destination') return place(o.destinationId, o.rawDestination)
  if (field === 'pickups') return `[${(o.pickups ?? []).map((p) => place(p.locationId, p.rawLocation)).join(', ')}]`
  return JSON.stringify(o[field])
}

/** One line per capture: its score, then each labelled field as ok or a miss with what was read. */
const captureLines = (reads) =>
  reads.map(({ id, score, fields }) => {
    const ok = score.fields.filter((f) => f.correct).length
    const each = score.fields.map((f) => (f.correct ? `${f.path} ok` : `${f.path} MISS (${readValue(fields, f.path)})`))
    return `- ${id}: ${ok}/${score.fields.length} · ${each.join(' · ')}`
  })

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const runs = plannedRuns(opts)
  if (runs.length === 0) throw new Error('nothing to run')

  // electron-vite only builds the app; vite's own SSR loader runs the real engine code from source here
  const vite = await createServer({
    root,
    configFile: false,
    logLevel: 'error',
    appType: 'custom',
    resolve: { alias: { '@core': join(root, 'src/core'), '@shared': join(root, 'src/shared') } },
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true }
  })
  try {
    const load = (p) => vite.ssrLoadModule(p)
    const [{ loadReferenceData }, { matchLocation }, { normalizeRead }, score, claude, openai, paddle, { decodePng }] = await Promise.all([
      load('/src/core/data/load.ts'),
      load('/src/core/data/match.ts'),
      load('/src/core/reader/normalize.ts'),
      load('/src/core/reader/evalScore.ts'),
      load('/src/main/reader/claude.ts'),
      load('/src/main/reader/openai.ts'),
      load('/src/main/reader/paddle.ts'),
      load('/tests/main/reader/decodePng.ts')
    ])
    const ref = loadReferenceData(join(root, 'data', 'reference'))
    const hints = { locations: ref.locations.map((l) => l.name), commodities: ref.commodities.map((c) => c.name) }
    const captures = loadLabels(opts.dir, matchLocation, ref.locations)

    const paidReads = runs.filter((r) => r.engine !== 'paddle').length * captures.length
    console.log(`${captures.length} labelled capture(s), ${runs.length} run(s), ${paidReads} paid API read(s)`)

    // keys come from the environment only (the app's own keys are encrypted for the app); never printed
    const secrets = { get: () => null }
    let lastUsage = null
    const claudeClient = (key, workspaceId) => {
      const real = claude.sdkClient(key, workspaceId)
      return {
        create: async (request, options) => {
          const response = await real.create(request, options)
          lastUsage = response.usage ?? null
          return response
        }
      }
    }

    const ocrDir = join(root, 'resources', 'ocr')
    const results = []
    for (const run of runs) {
      const settings = () => ({
        provider: run.engine === 'paddle' ? 'ocr' : run.engine,
        claudeModel: run.model ?? DEFAULT_CLAUDE_MODEL,
        claudeWorkspaceId: process.env.ANTHROPIC_WORKSPACE_ID || null,
        openaiModel: run.model
      })
      const reader =
        run.engine === 'claude'
          ? claude.createClaudeReader({ secrets, settings, createClient: claudeClient })
          : run.engine === 'openai'
            ? openai.createOpenAIReader({ secrets, settings })
            : paddle.createPaddleReader({ modelDir: ocrDir, decode: decodePng, recognize: paddle.createModelRecognizer(ocrDir) })
      const label = run.model === null ? run.engine : `${run.engine} / ${run.model}`
      if (!(await reader.available())) {
        console.warn(`${label} skipped: ${reader.unavailableReason?.() ?? 'OCR models are not installed (npm run fetch:ocr)'}`)
        continue
      }
      const scores = []
      const captureReads = []
      const times = []
      const costs = []
      const failures = []
      for (const c of captures) {
        lastUsage = null
        const started = performance.now()
        let fields = null
        try {
          fields = normalizeRead(await reader.read(readFileSync(c.png), hints), ref, null)
        } catch (e) {
          failures.push(`${c.id}: ${e?.name ?? 'Error'}`)
        }
        times.push(performance.now() - started)
        scores.push(score.scoreRead(c.expected, fields))
        captureReads.push({ id: c.id, score: scores[scores.length - 1], fields })
        if (run.engine === 'claude' && fields !== null) {
          const usage = lastUsage && { input_tokens: lastUsage.input_tokens ?? 0, output_tokens: lastUsage.output_tokens ?? 0 }
          costs.push(score.estimateCostUsd(run.model, usage))
        }
        process.stdout.write('.')
      }
      process.stdout.write('\n')

      const total = costs.length > 0 && costs.every((x) => x !== null) ? costs.reduce((a, b) => a + b, 0) : null
      results.push({
        label,
        reads: captures.length,
        failed: failures.length,
        sum: score.summarizeScores(scores),
        ms: times.reduce((a, b) => a + b, 0) / times.length,
        cost: run.engine === 'paddle' ? 'local' : total === null ? 'n/a' : `${usd(total)} (${usd(total / costs.length)}/read)`,
        failures,
        captureReads
      })
    }

    const header = ['Engine / model', 'Reads', 'Failed', 'Accuracy', 'Title', 'Reward', 'Max box', 'Commodity', 'SCU', 'Destination', 'Pickups', 'Mean ms', 'Cost']
    const rows = results.map((r) => [
      r.label,
      r.reads,
      r.failed,
      pct(r.sum.accuracy),
      ...['title', 'reward', 'maxBoxSize', 'commodity', 'scuTotal', 'destination', 'pickups'].map((k) => ratio(r.sum, k)),
      Math.round(r.ms),
      r.cost
    ])
    const table = [header, header.map(() => '---'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n')
    const failureLines = results.flatMap((r) => r.failures.map((f) => `- ${r.label}: ${f}`))
    const fieldLines = results.flatMap((r) => ['', `### ${r.label}`, ...captureLines(r.captureReads)])
    const date = new Date().toISOString().slice(0, 10)
    const body = [
      `# Reader evaluation ${date}`,
      '',
      `Captures: ${opts.dir} (${captures.length} labelled). Accuracy is correct fields / labelled fields; cost is estimated from the API token usage.`,
      '',
      table,
      ...(failureLines.length > 0 ? ['', '## Failed reads', ...failureLines] : []),
      '',
      '## Fields per capture',
      ...fieldLines
    ].join('\n')
    console.log(`\n${body}`)
    mkdirSync(join(root, 'eval-results'), { recursive: true })
    writeFileSync(join(root, 'eval-results', `${date}.md`), `${body}\n`)
    console.log(`\nwritten to eval-results/${date}.md`)
  } finally {
    await vite.close()
  }
}

main().catch((e) => {
  console.error(`eval:reader: ${e.message}`)
  process.exitCode = 1
})
