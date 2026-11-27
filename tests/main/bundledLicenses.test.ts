import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  assembleLicenseList,
  buildLicenseList,
  bundledLicensesPlugin,
  BUNDLED_LICENSES_FILE,
  lockfileProductionPackages,
  packageRootsOf,
  pickLicenseFiles,
  readPackageLicense
} from '../../scripts/bundledLicenses'

describe('lockfileProductionPackages', () => {
  it('lists every node_modules entry that is not dev-only, nested ones by their own name', () => {
    const lock = {
      packages: {
        '': { version: '1.0.0' },
        'node_modules/react': { version: '19.0.0' },
        'node_modules/vitest': { version: '3.0.0', dev: true },
        'node_modules/@scope/pkg': { version: '2.1.0' },
        'node_modules/a/node_modules/b': { version: '0.3.0' },
        'node_modules/linked': { version: '1.0.0', link: true },
        'node_modules/noversion': {}
      }
    }
    expect(lockfileProductionPackages(lock)).toEqual([
      { name: 'react', version: '19.0.0', path: 'node_modules/react' },
      { name: '@scope/pkg', version: '2.1.0', path: 'node_modules/@scope/pkg' },
      { name: 'b', version: '0.3.0', path: 'node_modules/a/node_modules/b' }
    ])
  })
  it('tolerates a lockfile without packages', () => {
    expect(lockfileProductionPackages({})).toEqual([])
    expect(lockfileProductionPackages(null)).toEqual([])
  })
})

describe('packageRootsOf', () => {
  it('maps module ids inside node_modules to their package folders, once each', () => {
    const ids = [
      'C:\\proj\\node_modules\\react\\index.js',
      '/proj/node_modules/react/cjs/react.production.js',
      '/proj/node_modules/three/build/three.module.js?commonjs-es-import',
      '\0/proj/node_modules/@react-three/fiber/dist/x.js',
      '/proj/node_modules/a/node_modules/b/lib.js',
      '/proj/src/client/App.tsx'
    ]
    expect(packageRootsOf(ids)).toEqual([
      '/proj/node_modules/@react-three/fiber',
      '/proj/node_modules/a/node_modules/b',
      '/proj/node_modules/react',
      '/proj/node_modules/three',
      'C:/proj/node_modules/react'
    ])
  })
  it('ignores a node_modules path with no package name', () => {
    expect(packageRootsOf(['/proj/node_modules/', '/proj/node_modules/@scope'])).toEqual([])
  })
})

describe('pickLicenseFiles', () => {
  it('takes LICENSE, LICENCE, COPYING and NOTICE files in any case or extension', () => {
    expect(pickLicenseFiles(['README.md', 'LICENSE', 'licence.txt', 'COPYING', 'NOTICE.md', 'LICENSE-MIT', 'package.json', 'licenses'])).toEqual(
      ['COPYING', 'licence.txt', 'LICENSE', 'LICENSE-MIT', 'NOTICE.md']
    )
  })
})

describe('assembleLicenseList', () => {
  const p = (name: string, version: string, license: string | null, text?: string) => ({
    name, version, license, texts: text ? [{ file: 'LICENSE', text }] : []
  })
  it('sorts by name, de-duplicates name@version and keeps the license text verbatim', () => {
    const out = assembleLicenseList([p('zod', '3.0.0', 'MIT', 'Zod license\n'), p('ws', '8.0.0', 'MIT', 'WS license'), p('zod', '3.0.0', 'MIT', 'Zod license'), p('zod', '2.0.0', 'MIT', 'Old')])
    expect(out).toContain('Bundled open-source packages (3)')
    expect(out.indexOf('ws@8.0.0 — MIT')).toBeLessThan(out.indexOf('zod@2.0.0 — MIT'))
    expect(out.indexOf('zod@2.0.0')).toBeLessThan(out.indexOf('zod@3.0.0'))
    expect(out.match(/zod@3\.0\.0/g)).toHaveLength(1)
    expect(out).toContain('WS license')
  })
  it('notes a package without a license file and shows its license field', () => {
    const out = assembleLicenseList([p('bare', '1.0.0', 'ISC'), p('odd', '1.0.0', null)])
    expect(out).toContain('bare@1.0.0 — ISC\n\n(no license file in package; license field: ISC)')
    expect(out).toContain('odd@1.0.0 — license not stated')
  })
})

describe('reading packages from disk', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'bca-lic-'))
    const pkg = (rel: string, json: object, files: Record<string, string> = {}) => {
      mkdirSync(join(dir, rel), { recursive: true })
      writeFileSync(join(dir, rel, 'package.json'), JSON.stringify(json))
      for (const [f, t] of Object.entries(files)) writeFileSync(join(dir, rel, f), t)
    }
    pkg('node_modules/prod', { name: 'prod', version: '1.0.0', license: 'MIT' }, { LICENSE: 'Prod text', 'README.md': 'x' })
    pkg('node_modules/devonly', { name: 'devonly', version: '1.0.0', license: 'MIT' }, { LICENSE: 'Dev text' })
    pkg('node_modules/bundled', { name: 'bundled', version: '2.0.0', license: { type: 'BSD-3-Clause' } }, { NOTICE: 'Bundled notice' })
    writeFileSync(
      join(dir, 'package-lock.json'),
      JSON.stringify({ packages: { '': {}, 'node_modules/prod': { version: '1.0.0' }, 'node_modules/devonly': { version: '1.0.0', dev: true }, 'node_modules/ghost': { version: '9.9.9' } } })
    )
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('readPackageLicense reads name, license field and license files; null without a package.json', () => {
    expect(readPackageLicense(join(dir, 'node_modules/prod'))).toEqual({ name: 'prod', version: '1.0.0', license: 'MIT', texts: [{ file: 'LICENSE', text: 'Prod text' }] })
    expect(readPackageLicense(join(dir, 'node_modules/bundled'))?.license).toBe('BSD-3-Clause')
    expect(readPackageLicense(join(dir, 'node_modules/missing'))).toBeNull()
  })

  it('buildLicenseList joins the lockfile production set and the bundled modules, skipping dev-only and absent packages', () => {
    const out = buildLicenseList(dir, [join(dir, 'node_modules/bundled/index.js'), join(dir, 'src/App.tsx')])
    expect(out).toContain('prod@1.0.0 — MIT')
    expect(out).toContain('Prod text')
    expect(out).toContain('bundled@2.0.0 — BSD-3-Clause')
    expect(out).toContain('Bundled notice')
    expect(out).not.toContain('devonly')
    expect(out).not.toContain('ghost')
  })

  it('the plugin emits the list as an asset built from the module ids of the chunks', () => {
    const emitted: { fileName: string; source: string }[] = []
    const plugin = bundledLicensesPlugin(dir)
    plugin.generateBundle.call(
      { emitFile: (f) => (emitted.push(f), 'id') },
      {},
      { 'a.js': { type: 'chunk', modules: { [join(dir, 'node_modules/bundled/index.js')]: {} } }, 'b.css': { type: 'asset' } }
    )
    expect(emitted).toHaveLength(1)
    expect(emitted[0].fileName).toBe(BUNDLED_LICENSES_FILE)
    expect(emitted[0].source).toContain('bundled@2.0.0')
  })
})
