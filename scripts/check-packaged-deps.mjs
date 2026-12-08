// After `npm run dist` / `npm run dist:dir` (postdist hooks): runs the built app as Node (ELECTRON_RUN_AS_NODE, no
// window) and proves it loads every runtime package from inside resources/app.asar, creates the LAN CA and loads the
// capture hotkey's key-state reader (koffi + user32 GetAsyncKeyState) with the app's own code. electron-builder packs only what package.json's dependencies reach through dependency edges; a
// package that is only a peer (asn1js in 0.1.0) stays out of app.asar, yet resolves from the repo's node_modules in
// tests and in dist/. Here it fails the build instead of failing on an installed PC.
//
//   node scripts/check-packaged-deps.mjs [<unpacked app folder>] [--require-update-config]   (default: dist/win-unpacked)
//
// --require-update-config also demands resources/app-update.yml naming electron-builder.yml's publish target: without
// it electron-updater fails every check (ENOENT) and Settings shows UPDATES UNAVAILABLE. electron-builder writes the
// file only for an installer (nsis) build, so a `--dir` build (npm run dist:dir) legitimately lacks it: leave the flag off there.
//
// The same file is the probe the built BCA.exe runs (`--probe <plan.json>`): it imports only Node built-ins at the top.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import Module, { builtinModules } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const ROOT = resolve(dirname(SELF), '..')
const PROBE_FLAG = '--probe'
const PROBE_TIMEOUT_MS = 120_000
const UPDATE_CONFIG_FLAG = '--require-update-config'

/** provider/owner/repo of the `publish:` block of electron-builder.yml (a minimal line parse: top-level key, 2-space children). */
export function publishTarget(yml) {
  const target = {}
  let inPublish = false
  for (const line of yml.split(/\r?\n/)) {
    if (/^\S/.test(line)) inPublish = /^publish:\s*$/.test(line)
    else if (inPublish) {
      const m = /^ {2}(provider|owner|repo):\s*(\S+)\s*$/.exec(line)
      if (m) target[m[1]] = m[2]
    }
  }
  return target
}

const yamlValue = (yml, key) => new RegExp('^' + key + ':\\s*(\\S+)\\s*$', 'm').exec(yml)?.[1]

/** Whether <appDir>/resources/app-update.yml exists and names the expected publish target (provider, owner, repo). */
export function checkUpdateConfig(appDir, expected) {
  const file = join(appDir, 'resources', 'app-update.yml')
  const unavailable = 'electron-updater would fail every update check and Settings would show UPDATES UNAVAILABLE'
  if (!existsSync(file)) {
    return { ok: false, message: `${file} is missing: ${unavailable} (electron-builder writes it only for an installer build, not --dir or --prepackaged)` }
  }
  const yml = readFileSync(file, 'utf8')
  for (const key of ['provider', 'owner', 'repo']) {
    const actual = yamlValue(yml, key)
    if (actual !== expected[key]) {
      return { ok: false, message: `${file}: ${key} is ${actual ?? 'missing'}, expected ${expected[key]}: ${unavailable}` }
    }
  }
  return { ok: true, message: `app-update.yml names ${expected.provider} ${expected.owner}/${expected.repo}` }
}

/** `@scope/name/sub/path` -> `@scope/name`, `name/sub` -> `name` */
export function packageName(specifier) {
  return specifier
    .split('/')
    .slice(0, specifier.startsWith('@') ? 2 : 1)
    .join('/')
}

const LOAD = /\b(require|import)\(\s*["']([^"'./][^"']*)["']\s*\)/g
const BUILTINS = new Set(builtinModules)

/** The packages built main-process code loads, and how (require or import): Node built-ins and electron left out. */
export function bundleSpecifiers(sources) {
  const found = new Map()
  for (const source of sources) {
    for (const [, kind, specifier] of source.matchAll(LOAD)) {
      if (specifier.startsWith('node:') || BUILTINS.has(specifier) || packageName(specifier) === 'electron') continue
      found.set(`${specifier}\0${kind}`, { kind, specifier })
    }
  }
  return [...found.values()].sort((a, b) => (a.specifier < b.specifier ? -1 : a.specifier > b.specifier ? 1 : a.kind < b.kind ? -1 : 1))
}

/** Finds package `name` from folder `fromDir` the way Node does: `node_modules` of that folder, then of each parent. */
export function nodeModulesResolver(readJson) {
  return (name, fromDir) => {
    for (let dir = fromDir; ; ) {
      const candidate = join(dir, 'node_modules', name)
      const pkg = readJson(join(candidate, 'package.json'))
      if (pkg) return { dir: candidate, pkg }
      const parent = dirname(dir)
      if (parent === dir) return null
      dir = parent
    }
  }
}

const byKey = (key) => (a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0)

/**
 * Every installed package the runtime packages `roots` need: their dependencies, their installed optional
 * dependencies and their required (non-optional) peer dependencies, transitively. `packages` lists them (folder
 * relative to `rootDir`, `/`-separated, and the chain that first reached them); `peerOnly` names those reached only
 * through peer edges, which electron-builder leaves out; `missing` names required packages that are not installed.
 */
export function walkRuntimeDeps(roots, resolvePkg, rootDir) {
  const found = new Map()
  const missing = new Map()
  const queue = roots.map((name) => ({ name, from: rootDir, via: [], peer: false, optional: false }))
  while (queue.length > 0) {
    const edge = queue.shift()
    const hit = resolvePkg(edge.name, edge.from)
    if (!hit) {
      if (!edge.optional && !missing.has(edge.name)) missing.set(edge.name, { name: edge.name, via: edge.via })
      continue
    }
    const seen = found.get(hit.dir)
    if (seen) {
      if (!edge.peer) seen.byDependency = true
      continue
    }
    found.set(hit.dir, {
      name: edge.name,
      version: hit.pkg.version,
      dir: relative(rootDir, hit.dir).split(sep).join('/'),
      via: edge.via,
      byDependency: !edge.peer
    })
    const via = [...edge.via, edge.name]
    const { dependencies = {}, optionalDependencies = {}, peerDependencies = {}, peerDependenciesMeta = {} } = hit.pkg
    for (const name of Object.keys({ ...dependencies, ...optionalDependencies }))
      queue.push({ name, from: hit.dir, via, peer: false, optional: name in optionalDependencies })
    for (const name of Object.keys(peerDependencies))
      if (peerDependenciesMeta[name]?.optional !== true) queue.push({ name, from: hit.dir, via, peer: true, optional: false })
  }
  const packages = [...found.values()].sort(byKey('dir'))
  return {
    packages: packages.map(({ name, version, dir, via }) => ({ name, version, dir, via })),
    peerOnly: packages
      .filter((p) => !p.byDependency)
      .map(({ name, via }) => ({ name, via }))
      .sort(byKey('name')),
    missing: [...missing.values()].sort(byKey('name'))
  }
}

const NOT_FOUND = /Cannot find (?:package|module) '([^']+)'/g

/** The packages named by Node's "Cannot find package/module" errors (paths ignored), unique and sorted. */
export function missingPackageNames(messages) {
  const names = new Set()
  for (const message of messages) {
    for (const [, specifier] of message.matchAll(NOT_FOUND)) {
      if (/^[./\\]|:|\\/.test(specifier)) continue
      names.add(packageName(specifier))
    }
  }
  return [...names].sort()
}

const normalized = (p) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))

/** Whether a file belongs to the packaged app: inside app.asar or app.asar.unpacked. */
export function isInsideApp(file, asar) {
  const f = normalized(file)
  return f.startsWith(normalized(asar) + sep) || f.startsWith(normalized(`${asar}.unpacked`) + sep)
}

const readJsonFile = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

const chain = (via) => (via.length > 0 ? via.join(' > ') : 'package.json')

/** Bundles scripts/packagedCaProbe.ts (and through it src/main/tls.ts) like electron-vite bundles the main process. */
async function buildCaProbe(outDir) {
  const { build } = await import('vite')
  await build({
    configFile: false,
    logLevel: 'silent',
    root: ROOT,
    publicDir: false,
    resolve: { alias: { '@core': join(ROOT, 'src/core'), '@shared': join(ROOT, 'src/shared') } },
    build: {
      ssr: true,
      outDir,
      emptyOutDir: true,
      minify: false,
      rollupOptions: { input: { caProbe: join(ROOT, 'scripts/packagedCaProbe.ts') }, output: { format: 'cjs' } }
    }
  })
  return join(outDir, 'caProbe.js')
}

async function check(appDir, requireUpdateConfig) {
  const exe = join(appDir, 'BCA.exe')
  const asar = join(appDir, 'resources', 'app.asar')
  if (!existsSync(exe) || !existsSync(asar)) {
    console.error(`check-packaged-deps: no packaged app at ${appDir} (BCA.exe and resources/app.asar) — build it with npm run dist:dir`)
    return 1
  }
  let updateConfigFailed = false
  if (requireUpdateConfig) {
    const result = checkUpdateConfig(appDir, publishTarget(readFileSync(join(ROOT, 'electron-builder.yml'), 'utf8')))
    console.log(`${result.ok ? 'ok   ' : 'FAIL '} ${result.message}`)
    updateConfigFailed = !result.ok
  }
  const pkg = readJsonFile(join(ROOT, 'package.json'))
  const walk = walkRuntimeDeps(Object.keys(pkg?.dependencies ?? {}), nodeModulesResolver(readJsonFile), ROOT)
  const unpacked = [...walk.missing.map((m) => m.name), ...walk.peerOnly.map((p) => p.name)]
  for (const m of walk.missing) console.log(`FAIL  not installed: ${m.name} (needed by ${chain(m.via)})`)
  for (const p of walk.peerOnly)
    console.log(`FAIL  ${p.name} is only a peer dependency (of ${chain(p.via)}): electron-builder will not pack it — add it to package.json dependencies`)

  const work = mkdtempSync(join(tmpdir(), 'bca-packaged-deps-'))
  try {
    const caProbe = await buildCaProbe(join(work, 'bundle'))
    const planFile = join(work, 'plan.json')
    writeFileSync(planFile, JSON.stringify({ asar, caProbe, packages: walk.packages }))
    console.log(`check-packaged-deps: running ${exe} as Node against ${asar}`)
    const run = spawnSync(exe, [SELF, PROBE_FLAG, planFile], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      encoding: 'utf8',
      timeout: PROBE_TIMEOUT_MS,
      windowsHide: true
    })
    process.stdout.write(run.stdout ?? '')
    process.stderr.write(run.stderr ?? '')
    if (run.error || run.status !== 0 || unpacked.length > 0 || updateConfigFailed) {
      const why = run.error ? `the probe did not run (${run.error.message})` : run.status !== 0 ? `exit ${run.status}` : 'see the FAIL lines above'
      console.error(`check-packaged-deps: FAILED (${why})${unpacked.length > 0 ? ` — not packed: ${[...new Set(unpacked)].sort().join(', ')}` : ''}`)
      return 1
    }
    return 0
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** Every .js/.cjs file under a folder (app.asar folders included: Electron reads them as folders). */
function scriptsUnder(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    if (statSync(p).isDirectory()) return scriptsUnder(p)
    return p.endsWith('.js') || p.endsWith('.cjs') ? [p] : []
  })
}

/** `name@version` of every package in a node_modules folder and in the node_modules folders nested in it. */
function packagesUnder(nodeModules, out = new Set()) {
  if (!existsSync(nodeModules)) return out
  for (const entry of readdirSync(nodeModules)) {
    const dirs = entry.startsWith('@') ? readdirSync(join(nodeModules, entry)).map((n) => join(nodeModules, entry, n)) : [join(nodeModules, entry)]
    for (const dir of dirs) {
      const pkg = readJsonFile(join(dir, 'package.json'))
      if (pkg?.name) out.add(`${pkg.name}@${pkg.version}`)
      packagesUnder(join(dir, 'node_modules'), out)
    }
  }
  return out
}

const firstLine = (e) => (e instanceof Error ? e.message : String(e)).split('\n')[0]

/** Inside the packaged app (BCA.exe as Node): every package from app.asar, the shipped bundle's loads, the CA, the key state. */
async function probe(planFile) {
  const { asar, caProbe, packages } = JSON.parse(readFileSync(planFile, 'utf8'))
  const failures = []
  const ok = (what) => console.log(`ok    ${what}`)
  const fail = (what, e) => {
    failures.push(firstLine(e))
    console.log(`FAIL  ${what}: ${firstLine(e)}`)
  }

  // An installed BCA has nothing above app.asar, but this build sits inside the repo, whose node_modules Node would
  // reach by walking up from app.asar: a package found only outside the app counts as missing.
  Module.registerHooks({
    resolve(specifier, context, nextResolve) {
      const result = nextResolve(specifier, context)
      if (result.url.startsWith('file:') && !isInsideApp(fileURLToPath(result.url), asar)) {
        const from = context.parentURL?.startsWith('file:') ? fileURLToPath(context.parentURL) : (context.parentURL ?? 'the probe')
        throw Object.assign(new Error(`Cannot find package '${packageName(specifier)}' imported from ${from} (found only outside the app, at ${fileURLToPath(result.url)})`), {
          code: 'ERR_MODULE_NOT_FOUND'
        })
      }
      return result
    }
  })

  // a module that lives in app.asar/out/main next to the app's own bundle: its require() and import() resolve as the app's do
  const appModule = (name, code) => {
    const file = join(asar, 'out', 'main', name)
    const m = new Module(file, null)
    m.filename = file
    m.paths = Module._nodeModulePaths(dirname(file))
    m._compile(code, file)
    return m.exports
  }

  // electron-builder lays node_modules out again (hoisting nested copies where it can): look for name@version anywhere
  const packed = packagesUnder(join(asar, 'node_modules'))
  const absent = packages.filter((p) => !packed.has(`${p.name}@${p.version}`))
  for (const p of absent) fail(`packed  ${p.name}@${p.version}`, new Error(`Cannot find package '${p.name}' in app.asar (needed by ${chain(p.via)})`))
  if (absent.length === 0) ok(`all ${packages.length} runtime packages (name@version) are in app.asar`)

  let ca = null
  try {
    ca = appModule('__bca_ca_probe__.js', readFileSync(caProbe, 'utf8'))
    ca.installReflectMetadata()
    ok('Reflect metadata shim (src/main/reflectMetadata.ts) installed')
  } catch (e) {
    fail('CA probe', e)
  }

  const load = appModule('__bca_load_probe__.js', 'module.exports = (kind, specifier) => (kind === "import" ? import(specifier) : require(specifier))')
  const shipped = scriptsUnder(join(asar, 'out', 'main')).map((f) => readFileSync(f, 'utf8'))
  for (const { kind, specifier } of bundleSpecifiers(shipped)) {
    try {
      await load(kind, specifier)
      ok(`${kind.padEnd(7)} ${specifier}`)
    } catch (e) {
      fail(`${kind.padEnd(7)} ${specifier}`, e)
    }
  }

  if (ca) {
    try {
      ok(`LAN CA created by src/main/tls.ts (EC P-256, critical name constraints): ${await ca.checkCa()}`)
    } catch (e) {
      fail('LAN CA', e)
    }
    // the capture hotkey polls GetAsyncKeyState through koffi: its native module must load from app.asar.unpacked
    try {
      const native = ca.checkKeyState()
      if (!isInsideApp(native, asar)) throw new Error(`koffi's native module loaded from outside the app: ${native}`)
      ok(`capture hotkey key-state reader (src/main/capture/keyState.ts): koffi loaded user32 GetAsyncKeyState from ${native}`)
    } catch (e) {
      fail('capture hotkey key-state reader', e)
    }
    // a capture whose window image is empty falls back to the display the game window is on (EnumWindows, DwmGetWindowAttribute or GetWindowRect)
    try {
      ok(`capture game-window lookup (src/main/capture/gameWindow.ts): koffi loaded user32 EnumWindows and the window frame calls (${ca.checkGameWindow()})`)
    } catch (e) {
      fail('capture game-window lookup', e)
    }
  }

  if (failures.length > 0) {
    const names = missingPackageNames(failures)
    console.log(`check-packaged-deps: ${failures.length} problem(s)${names.length > 0 ? `; missing from app.asar: ${names.join(', ')}` : ''}`)
    return 1
  }
  console.log('check-packaged-deps: OK — the packaged app loads every runtime package from app.asar, creates the LAN CA and reads the key state')
  return 0
}

async function main(argv) {
  if (argv[0] === PROBE_FLAG) return probe(argv[1])
  const folder = argv.find((a) => !a.startsWith('--'))
  return check(resolve(folder ?? join(ROOT, 'dist', 'win-unpacked')), argv.includes(UPDATE_CONFIG_FLAG))
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code
    },
    (e) => {
      console.error(`check-packaged-deps: ${e instanceof Error ? e.stack : String(e)}`)
      process.exitCode = 1
    }
  )
}
