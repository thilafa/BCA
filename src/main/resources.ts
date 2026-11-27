// Where the files BCA ships with live: next to app.asar in the installed app, in the repository in development.
import { join } from 'node:path'
import { app } from 'electron'

/** What decides a resource's location; resourcePath reads it from Electron, tests pass their own. */
export interface ResourceEnv {
  isPackaged: boolean
  /** the installed app's resources folder (process.resourcesPath) */
  resourcesPath: string
  /** the app's own folder: app.asar when packaged, the repository root in development */
  appRoot: string
}

/**
 * The installed layout (electron-builder.yml) names every resource. In development a top-level entry lives
 * under the repository root, at the same path unless it is listed here.
 */
const DEV_LOCATIONS: Record<string, string[]> = {
  // npm run fetch:ocr downloads the models to resources/ocr; the installer ships them as ocr
  ocr: ['resources', 'ocr'],
  // app.asar packs the repository's package files (out/, package.json)
  'app.asar': []
}

export function resolveResource(env: ResourceEnv, segments: string[]): string {
  if (env.isPackaged) return join(env.resourcesPath, ...segments)
  const [top, ...rest] = segments
  const dev = top === undefined ? [] : (DEV_LOCATIONS[top] ?? [top])
  return join(env.appRoot, ...dev, ...rest)
}

/**
 * A bundled file or folder, named by its path in the installed resources folder: `resourcePath('data',
 * 'reference')`, `resourcePath('ocr')`, `resourcePath('app.asar', 'out', 'renderer')`.
 */
export function resourcePath(...segments: string[]): string {
  return resolveResource({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, appRoot: app.getAppPath() }, segments)
}
