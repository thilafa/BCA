import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  bundleSpecifiers,
  checkUpdateConfig,
  isInsideApp,
  missingPackageNames,
  nodeModulesResolver,
  packageName,
  publishTarget,
  walkRuntimeDeps
} from '../../scripts/check-packaged-deps.mjs'
import { checkCa, checkKeyState } from '../../scripts/packagedCaProbe'

const ROOT = resolve(__dirname, '../..')

/** an in-memory node_modules tree: package folder (relative to R) -> package.json */
const R = resolve('/fake-app')
const tree: Record<string, object> = {
  'node_modules/a': { name: 'a', version: '1.0.0', dependencies: { b: '^1' }, peerDependencies: { c: '^1', h: '^1', i: '^1', j: '^1' }, peerDependenciesMeta: { j: { optional: true } } },
  'node_modules/b': { name: 'b', version: '1.0.0', dependencies: { d: '^2', a: '^1' } },
  'node_modules/b/node_modules/d': { name: 'd', version: '2.0.0' },
  'node_modules/d': { name: 'd', version: '1.0.0' },
  'node_modules/c': { name: 'c', version: '1.0.0', peerDependencies: { e: '^1' }, peerDependenciesMeta: { e: { optional: true } } },
  'node_modules/e': { name: 'e', version: '1.0.0' },
  'node_modules/f': { name: 'f', version: '1.0.0', dependencies: { a: '^1', i: '^1' }, optionalDependencies: { g: '^1' } },
  'node_modules/i': { name: 'i', version: '1.0.0' },
  'node_modules/@s/k': { name: '@s/k', version: '3.0.0', peerDependencies: { c: '^1' } }
}
const files = new Map(Object.entries(tree).map(([dir, pkg]) => [join(R, dir, 'package.json'), pkg]))
const readJson = (file: string): unknown => files.get(file) ?? null

describe('check-packaged-deps: dependency walk', () => {
  it('resolves a package the way Node does: the nearest node_modules first, then each parent folder', () => {
    const find = nodeModulesResolver(readJson)
    expect(find('d', join(R, 'node_modules/b'))).toEqual({ dir: join(R, 'node_modules/b/node_modules/d'), pkg: tree['node_modules/b/node_modules/d'] })
    expect(find('d', R)).toEqual({ dir: join(R, 'node_modules/d'), pkg: tree['node_modules/d'] })
    expect(find('@s/k', join(R, 'node_modules/a'))?.dir).toBe(join(R, 'node_modules/@s/k'))
    expect(find('nope', join(R, 'node_modules/a'))).toBeNull()
  })

  it('follows dependencies, installed optional dependencies and required peers, through cycles', () => {
    const walk = walkRuntimeDeps(['f'], nodeModulesResolver(readJson), R)
    expect(walk.packages.map((p) => `${p.dir} ${p.version}`)).toEqual([
      'node_modules/a 1.0.0',
      'node_modules/b 1.0.0',
      'node_modules/b/node_modules/d 2.0.0',
      'node_modules/c 1.0.0',
      'node_modules/f 1.0.0',
      'node_modules/i 1.0.0'
    ])
    expect(walk.packages.find((p) => p.name === 'd')?.via).toEqual(['f', 'a', 'b'])
  })

  it('names the peers that only a peer edge reaches: electron-builder leaves those out of app.asar', () => {
    const walk = walkRuntimeDeps(['f'], nodeModulesResolver(readJson), R)
    // c is only ever a peer (of a); i is a peer of a but also a dependency of f, so it is packed
    expect(walk.peerOnly).toEqual([{ name: 'c', via: ['f', 'a'] }])
  })

  it('reports required packages that are not installed, and ignores optional ones', () => {
    const walk = walkRuntimeDeps(['f', 'zz'], nodeModulesResolver(readJson), R)
    // h: a required peer of a that is not installed; g (optional dependency) and j (optional peer) are skipped
    expect(walk.missing).toEqual([
      { name: 'h', via: ['f', 'a'] },
      { name: 'zz', via: [] }
    ])
  })

  it('a peer listed as a root is a dependency, not a peer-only package', () => {
    const walk = walkRuntimeDeps(['@s/k', 'c'], nodeModulesResolver(readJson), R)
    expect(walk.peerOnly).toEqual([])
    expect(walk.packages.map((p) => p.name)).toEqual(['@s/k', 'c'])
  })

  it('finds asn1js as a peer-only package of the real certificate libraries', () => {
    const fsJson = (file: string): unknown => {
      try {
        return JSON.parse(readFileSync(file, 'utf8')) as unknown
      } catch {
        return null
      }
    }
    const walk = walkRuntimeDeps(['@peculiar/x509', '@peculiar/asn1-x509'], nodeModulesResolver(fsJson), ROOT)
    expect(walk.peerOnly.map((p) => p.name)).toEqual(['@peculiar/asn1-schema', 'asn1js'])
  })
})

describe('check-packaged-deps: helpers', () => {
  it('packageName keeps the scope and drops a subpath', () => {
    expect(packageName('@anthropic-ai/sdk/helpers/beta/zod')).toBe('@anthropic-ai/sdk')
    expect(packageName('openai/helpers/zod')).toBe('openai')
    expect(packageName('ws')).toBe('ws')
  })

  it('bundleSpecifiers lists the packages built code loads, with how it loads them', () => {
    const src = [
      'const a = require("ws"); const b = require( "openai/helpers/zod" ); require("node:fs"); require("fs");',
      'require("electron"); require("./chunks/x.js"); import("@peculiar/x509"); require("ws")',
      "await import('onnxruntime-node')"
    ]
    expect(bundleSpecifiers(src)).toEqual([
      { kind: 'import', specifier: '@peculiar/x509' },
      { kind: 'import', specifier: 'onnxruntime-node' },
      { kind: 'require', specifier: 'openai/helpers/zod' },
      { kind: 'require', specifier: 'ws' }
    ])
  })

  it('missingPackageNames reads the package out of Node resolution errors', () => {
    expect(
      missingPackageNames([
        "Cannot find package 'asn1js' imported from C:\\app\\resources\\app.asar\\node_modules\\@peculiar\\asn1-schema\\build\\types\\bit_string.js",
        "Cannot find module '@scope/x/sub'\nRequire stack:\n- C:\\app\\x.js",
        "Cannot find package 'asn1js' imported from elsewhere",
        'some other failure'
      ])
    ).toEqual(['@scope/x', 'asn1js'])
  })

  it('isInsideApp accepts app.asar and app.asar.unpacked only', () => {
    const asar = join(R, 'resources', 'app.asar')
    expect(isInsideApp(join(asar, 'node_modules', 'ws', 'index.js'), asar)).toBe(true)
    expect(isInsideApp(join(`${asar}.unpacked`, 'node_modules', 'onnxruntime-node', 'bin', 'x.node'), asar)).toBe(true)
    expect(isInsideApp(join(R, 'node_modules', 'asn1js', 'build', 'index.js'), asar)).toBe(false)
    expect(isInsideApp(join(R, 'resources', 'app.asarx', 'y.js'), asar)).toBe(false)
  })
})

describe('check-packaged-deps: CA probe and CLI', () => {
  it('the CA probe creates the LAN CA with the app code and checks its critical name constraints', async () => {
    await expect(checkCa()).resolves.toMatch(/^CN=BCA Local CA \([0-9A-F]{8}\)$/)
    // key generation can pass 5 s while the whole suite loads the CPU
  }, 30_000)

  it.runIf(process.platform === 'win32')("the key-state probe loads koffi's native module and reads a key", () => {
    expect(checkKeyState()).toMatch(/koffi\.node$/)
  })

  it('fails clearly when there is no packaged app to check', () => {
    const r = spawnSync(process.execPath, [resolve(ROOT, 'scripts/check-packaged-deps.mjs'), join(ROOT, 'no-such-build')], { encoding: 'utf8' })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('BCA.exe')
    expect(r.stderr).toContain('npm run dist:dir')
    // a fresh Node process: its start alone can pass 5 s while the whole suite loads the CPU
  }, 30_000)
})

describe('check-packaged-deps: app-update.yml', () => {
  const GOOD = 'owner: thilafa\nrepo: BCA\nprovider: github\nreleaseType: draft\nupdaterCacheDirName: bca-updater\n'
  const expected = { provider: 'github', owner: 'thilafa', repo: 'BCA' }
  const withApp = (yml: string | null, run: (appDir: string) => void): void => {
    const dir = mkdtempSync(join(tmpdir(), 'bca-update-yml-'))
    try {
      mkdirSync(join(dir, 'resources'), { recursive: true })
      if (yml !== null) writeFileSync(join(dir, 'resources', 'app-update.yml'), yml)
      run(dir)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  it('passes for the file electron-builder writes for the github publisher (CRLF too)', () => {
    withApp(GOOD, (dir) => expect(checkUpdateConfig(dir, expected).ok).toBe(true))
    withApp(GOOD.replace(/\n/g, '\r\n'), (dir) => expect(checkUpdateConfig(dir, expected).ok).toBe(true))
  })

  it('fails when the file is missing, saying electron-updater would show UPDATES UNAVAILABLE', () => {
    withApp(null, (dir) => {
      const r = checkUpdateConfig(dir, expected)
      expect(r.ok).toBe(false)
      expect(r.message).toContain('app-update.yml')
      expect(r.message).toContain('UPDATES UNAVAILABLE')
    })
  })

  it.each([
    ['provider', GOOD.replace('provider: github', 'provider: generic')],
    ['owner', GOOD.replace('owner: thilafa', 'owner: someone')],
    ['repo', GOOD.replace('repo: BCA', 'repo: other')]
  ])('fails when the %s differs', (key, yml) => {
    withApp(yml, (dir) => {
      const r = checkUpdateConfig(dir, expected)
      expect(r.ok).toBe(false)
      expect(r.message).toContain(key)
    })
  })

  it('reads provider, owner and repo from the publish block of electron-builder.yml', () => {
    expect(publishTarget('appId: x\npublish:\n  provider: github\n  owner: o\n  repo: R\n  # note\n  releaseType: draft\nwin:\n  target: nsis\n')).toEqual({
      provider: 'github',
      owner: 'o',
      repo: 'R'
    })
    expect(publishTarget(readFileSync(join(ROOT, 'electron-builder.yml'), 'utf8'))).toEqual(expected)
  })

  it('the CLI flag --require-update-config fails an app folder that has no app-update.yml', () => {
    withApp(null, (dir) => {
      const r = spawnSync(process.execPath, [resolve(ROOT, 'scripts/check-packaged-deps.mjs'), dir, '--require-update-config'], { encoding: 'utf8' })
      expect(r.status).toBe(1)
    })
    // a fresh Node process, as above
  }, 30_000)
})
