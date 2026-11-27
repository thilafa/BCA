// Builds the "Bundled open-source packages" list the About screen shows: every npm package that ships inside
// the installer, with its license text. Pure helpers plus one Rollup plugin (electron.vite.config.ts, renderer build).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** One shipped package: the license field of its package.json and the text of its license files. */
export interface PackageLicense {
  name: string
  version: string
  /** SPDX expression from package.json, or null when it names none */
  license: string | null
  /** LICENSE/LICENCE/COPYING/NOTICE files, verbatim */
  texts: { file: string; text: string }[]
}

/** Where the renderer build emits the list (out/renderer/<this>); the main process finds it next to the client files. */
export const BUNDLED_LICENSES_FILE = 'notices/bundled-licenses.txt'

const SEPARATOR = `\n${'-'.repeat(72)}\n`
const MODULES = 'node_modules/'

interface LockEntry {
  version?: string
  dev?: boolean
  link?: boolean
}

/** Production packages of a package-lock.json (v2/v3): every node_modules entry that is not dev-only, with its path in the lockfile. */
export function lockfileProductionPackages(lock: unknown): { name: string; version: string; path: string }[] {
  const packages = (lock as { packages?: Record<string, LockEntry> } | null)?.packages ?? {}
  const out: { name: string; version: string; path: string }[] = []
  for (const [path, entry] of Object.entries(packages)) {
    const i = path.lastIndexOf(MODULES)
    if (i < 0 || entry.dev === true || entry.link === true || !entry.version) continue
    out.push({ name: path.slice(i + MODULES.length), version: entry.version, path })
  }
  return out
}

/** Package folders (…/node_modules/name, scoped names included) that the given module ids live in; ids outside node_modules are ignored. */
export function packageRootsOf(moduleIds: Iterable<string>): string[] {
  const roots = new Set<string>()
  for (const raw of moduleIds) {
    const id = raw.replace(/^\0/, '').replace(/[?#].*$/, '').replace(/\\/g, '/')
    const marker = '/node_modules/'
    const i = id.lastIndexOf(marker)
    if (i < 0) continue
    const parts = id.slice(i + marker.length).split('/')
    const scoped = parts[0].startsWith('@')
    const nameParts = scoped ? parts.slice(0, 2) : parts.slice(0, 1)
    if (nameParts.length < (scoped ? 2 : 1) || nameParts.some((p) => p === '')) continue
    roots.add(id.slice(0, i + marker.length) + nameParts.join('/'))
  }
  return [...roots].sort()
}

const LICENSE_FILE = /^(licen[cs]e|copying|notice)([-._].*)?$/i

/** The license-like files among a folder's file names, sorted. */
export function pickLicenseFiles(names: string[]): string[] {
  return names.filter((n) => LICENSE_FILE.test(n)).sort((a, b) => a.localeCompare(b))
}

/** `name@version — LICENSE` and the license texts; a note instead when the package has no license file. */
export function formatPackage(p: PackageLicense): string {
  const head = `${p.name}@${p.version} — ${p.license ?? 'license not stated'}`
  if (p.texts.length === 0) return `${head}\n\n(no license file in package; license field: ${p.license ?? 'none'})`
  return `${head}\n\n${p.texts.map((t) => t.text.trim()).join('\n\n')}`
}

/** The whole list: sorted by name, one entry per name@version. */
export function assembleLicenseList(packages: PackageLicense[]): string {
  const byKey = new Map<string, PackageLicense>()
  for (const p of packages) if (!byKey.has(`${p.name}@${p.version}`)) byKey.set(`${p.name}@${p.version}`, p)
  const sorted = [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
  return `Bundled open-source packages (${sorted.length})\n\n` + sorted.map(formatPackage).join(SEPARATOR) + '\n'
}

function licenseField(pkg: { license?: unknown; licenses?: unknown }): string | null {
  const l = pkg.license
  if (typeof l === 'string' && l !== '') return l
  if (typeof l === 'object' && l !== null && typeof (l as { type?: unknown }).type === 'string') return (l as { type: string }).type
  if (Array.isArray(pkg.licenses)) {
    const types = pkg.licenses.map((x: { type?: unknown }) => x?.type).filter((t): t is string => typeof t === 'string')
    if (types.length > 0) return `(${types.join(' OR ')})`
  }
  return null
}

/** Reads a package folder: its package.json and license files; null when it has no readable package.json. */
export function readPackageLicense(root: string, fallback?: { name: string; version: string }): PackageLicense | null {
  let pkg: { name?: string; version?: string; license?: unknown; licenses?: unknown }
  try {
    pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  } catch {
    return null
  }
  const name = pkg.name ?? fallback?.name
  const version = pkg.version ?? fallback?.version
  if (!name || !version) return null
  const texts: PackageLicense['texts'] = []
  for (const file of pickLicenseFiles(readdirSync(root))) {
    try {
      if (statSync(join(root, file)).isFile()) texts.push({ file, text: readFileSync(join(root, file), 'utf8') })
    } catch {
      // unreadable file: the entry then names the license field only
    }
  }
  return { name, version, license: licenseField(pkg), texts }
}

/** The text of the whole list for a project: the lockfile's production packages plus the packages in `bundledModuleIds`. */
export function buildLicenseList(projectRoot: string, bundledModuleIds: Iterable<string>): string {
  const found: PackageLicense[] = []
  const lockPath = join(projectRoot, 'package-lock.json')
  if (existsSync(lockPath)) {
    for (const p of lockfileProductionPackages(JSON.parse(readFileSync(lockPath, 'utf8')))) {
      const license = readPackageLicense(join(projectRoot, p.path), p)
      if (license) found.push(license)
    }
  }
  for (const root of packageRootsOf(bundledModuleIds)) {
    const license = readPackageLicense(root)
    if (license) found.push(license)
  }
  return assembleLicenseList(found)
}

/**
 * Rollup plugin for the renderer build: after bundling, emits the license list as an asset of that build
 * (a build's own output is never emptied by another target's build). The renderer's packages come from the
 * modules it bundled; the main process and the OCR worker load their dependencies at run time, so the
 * lockfile's production set covers them.
 */
export function bundledLicensesPlugin(projectRoot: string): {
  name: string
  generateBundle(this: { emitFile(file: { type: 'asset'; fileName: string; source: string }): string }, options: unknown, bundle: Record<string, { type: string; modules?: Record<string, unknown> }>): void
} {
  return {
    name: 'bca-bundled-licenses',
    generateBundle(_options, bundle) {
      const ids = new Set<string>()
      for (const item of Object.values(bundle)) if (item.type === 'chunk') for (const id of Object.keys(item.modules ?? {})) ids.add(id)
      this.emitFile({ type: 'asset', fileName: BUNDLED_LICENSES_FILE, source: buildLicenseList(projectRoot, ids) })
    }
  }
}
