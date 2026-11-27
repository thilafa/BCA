import { readdirSync, readFileSync, statSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { nodeModulesResolver, walkRuntimeDeps } from '../../scripts/check-packaged-deps.mjs'
import { buildMainBundle } from './buildMainBundle'

const ROOT = resolve(__dirname, '../..')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  dependencies: Record<string, string>
  devDependencies: Record<string, string>
}
const readJson = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as unknown
  } catch {
    return null
  }
}
const installedVersion = (name: string): string => (readJson(join(ROOT, 'node_modules', name, 'package.json')) as { version: string }).version

/** `@scope/name/sub/path` -> `@scope/name`, `name/sub` -> `name` */
const packageName = (specifier: string): string => specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/')

// electron-builder copies every `dependencies` package into app.asar; the renderer is bundled by Vite, so only
// what the main-process bundle loads at runtime belongs there.
describe('package.json dependencies', () => {
  let bundle: Awaited<ReturnType<typeof buildMainBundle>>
  let required: string[]
  beforeAll(async () => {
    bundle = await buildMainBundle()
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]))
    const specifiers = files(bundle.dir)
      .filter((f) => f.endsWith('.js') || f.endsWith('.cjs'))
      .flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/\b(?:require|import)\(\s*["']([^"'./][^"']*)["']\s*\)/g)].map((m) => m[1]!))
    const builtins = new Set(builtinModules)
    required = [...new Set(specifiers.map(packageName))]
      .filter((name) => !name.startsWith('node:') && !builtins.has(name) && name !== 'electron')
      .sort()
  }, 120_000)
  afterAll(() => bundle?.remove())

  it('found the packages the main process loads', () => {
    expect(required).toEqual(expect.arrayContaining(['onnxruntime-node', 'ws', '@peculiar/x509', '@peculiar/asn1-x509', '@peculiar/asn1-schema']))
  })

  // electron-builder packs only what package.json's dependencies reach through dependency edges: a package that is
  // only a peer (asn1js, a peer of @peculiar/asn1-schema) stays out of app.asar unless listed here
  it('include every required peer of the runtime packages that nothing depends on', () => {
    const walk = walkRuntimeDeps(required, nodeModulesResolver(readJson), ROOT)
    expect(walk.missing).toEqual([])
    expect(walk.peerOnly.map((p) => p.name)).toEqual(['asn1js'])
    expect(pkg.dependencies['asn1js']).toBe(installedVersion('asn1js'))
  })

  it('are exactly the packages the main-process bundle loads at runtime, plus their unpacked peers', () => {
    const peers = walkRuntimeDeps(required, nodeModulesResolver(readJson), ROOT).peerOnly.map((p) => p.name)
    expect(Object.keys(pkg.dependencies).sort()).toEqual([...new Set([...required, ...peers])].sort())
  })

  it('leave no runtime package reachable only as a peer', () => {
    const walk = walkRuntimeDeps(Object.keys(pkg.dependencies), nodeModulesResolver(readJson), ROOT)
    expect(walk.missing).toEqual([])
    expect(walk.peerOnly).toEqual([])
  })

  it('never list a runtime package as a devDependency', () => {
    expect(required.filter((name) => name in pkg.devDependencies)).toEqual([])
  })
})
