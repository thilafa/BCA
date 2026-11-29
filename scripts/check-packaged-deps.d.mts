export interface PackageJson {
  name?: string
  version?: string
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  peerDependenciesMeta?: Record<string, { optional?: boolean }>
}
export type PackageResolver = (name: string, fromDir: string) => { dir: string; pkg: PackageJson } | null
export interface RuntimeDeps {
  packages: { name: string; version: string | undefined; dir: string; via: string[] }[]
  peerOnly: { name: string; via: string[] }[]
  missing: { name: string; via: string[] }[]
}
export function packageName(specifier: string): string
export function bundleSpecifiers(sources: string[]): { kind: 'require' | 'import'; specifier: string }[]
export function nodeModulesResolver(readJson: (file: string) => unknown): PackageResolver
export function walkRuntimeDeps(roots: string[], resolvePkg: PackageResolver, rootDir: string): RuntimeDeps
export function missingPackageNames(messages: string[]): string[]
export function isInsideApp(file: string, asar: string): boolean
export interface PublishTarget {
  provider?: string
  owner?: string
  repo?: string
}
export function publishTarget(yml: string): PublishTarget
export function checkUpdateConfig(appDir: string, expected: PublishTarget): { ok: boolean; message: string }
