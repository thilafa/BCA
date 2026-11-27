import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const electronApp = vi.hoisted(() => ({ isPackaged: false, getAppPath: (): string => '' }))
vi.mock('electron', () => ({ app: electronApp }))

import { resolveResource, resourcePath } from '../../src/main/resources'

const RESOURCES = join('C:', 'Users', 'p', 'AppData', 'Local', 'Programs', 'BCA', 'resources')
const REPO = join('C:', 'Projects', 'BCA')
const packaged = { isPackaged: true, resourcesPath: RESOURCES, appRoot: join(RESOURCES, 'app.asar') }
const dev = { isPackaged: false, resourcesPath: join(REPO, 'node_modules', 'electron', 'dist', 'resources'), appRoot: REPO }

describe('resolveResource', () => {
  it('packaged: a path under the resources folder', () => {
    expect(resolveResource(packaged, ['data', 'reference'])).toBe(join(RESOURCES, 'data', 'reference'))
    expect(resolveResource(packaged, ['ocr'])).toBe(join(RESOURCES, 'ocr'))
    expect(resolveResource(packaged, ['app.asar', 'out', 'renderer'])).toBe(join(RESOURCES, 'app.asar', 'out', 'renderer'))
  })

  it('development: the same resource in the repository', () => {
    expect(resolveResource(dev, ['data', 'reference'])).toBe(join(REPO, 'data', 'reference'))
    // npm run fetch:ocr puts the models in resources/ocr; the installer ships them as resources/ocr -> ocr
    expect(resolveResource(dev, ['ocr'])).toBe(join(REPO, 'resources', 'ocr'))
    expect(resolveResource(dev, ['ocr', 'det.onnx'])).toBe(join(REPO, 'resources', 'ocr', 'det.onnx'))
    // app.asar holds the repository's package files (out/, package.json)
    expect(resolveResource(dev, ['app.asar', 'out', 'renderer'])).toBe(join(REPO, 'out', 'renderer'))
  })
})

describe('resourcePath', () => {
  const realResources = process.resourcesPath
  afterEach(() => Object.defineProperty(process, 'resourcesPath', { value: realResources, configurable: true }))

  it('reads the mode and folders from Electron', () => {
    Object.defineProperty(process, 'resourcesPath', { value: RESOURCES, configurable: true })
    electronApp.isPackaged = true
    electronApp.getAppPath = () => join(RESOURCES, 'app.asar')
    expect(resourcePath('ocr')).toBe(join(RESOURCES, 'ocr'))
    electronApp.isPackaged = false
    electronApp.getAppPath = () => REPO
    expect(resourcePath('ocr')).toBe(join(REPO, 'resources', 'ocr'))
    expect(resourcePath('data', 'reference')).toBe(join(REPO, 'data', 'reference'))
  })
})

describe('main-process loaders', () => {
  const MAIN = resolve(__dirname, '../../src/main')
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f)
      return statSync(p).isDirectory() ? files(p) : [p]
    })

  it('find bundled files only through resourcePath', () => {
    // data/reference, resources/ocr (as one string or as join segments) and paths relative to the built code
    const bundled = [/(?<!core\/)data['"]?\s*[,/\\]\s*['"]?reference/, /resources['"]?\s*[,/\\]\s*['"]?ocr/, /__dirname/, /resourcesPath/, /getAppPath/]
    const offenders = files(MAIN)
      .filter((f) => f !== join(MAIN, 'resources.ts'))
      .flatMap((f) => {
        const text = readFileSync(f, 'utf8').replace(/resourcePath\([^)]*\)/g, 'resourcePath()')
        return bundled.filter((re) => re.test(text)).map((re) => `${f.slice(MAIN.length + 1)}: ${re.source}`)
      })
    expect(offenders).toEqual([])
  })
})
