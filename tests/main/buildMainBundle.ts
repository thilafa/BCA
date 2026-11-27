// Bundles the main-process entries (the app and the OCR worker) the way electron-vite does: CommonJS with every
// package left external, so the output's require/import specifiers are exactly what the packaged app loads.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'vite'

const ROOT = resolve(__dirname, '../..')

export async function buildMainBundle(): Promise<{ dir: string; remove(): void }> {
  const parent = join(ROOT, 'node_modules', '.cache', 'bca-tests')
  mkdirSync(parent, { recursive: true })
  const dir = mkdtempSync(join(parent, 'main-'))
  await build({
    configFile: false,
    logLevel: 'silent',
    root: ROOT,
    publicDir: false,
    resolve: { alias: { '@core': resolve(ROOT, 'src/core'), '@shared': resolve(ROOT, 'src/shared') } },
    build: {
      ssr: true,
      outDir: dir,
      emptyOutDir: true,
      minify: false,
      rollupOptions: {
        input: { index: resolve(ROOT, 'src/main/index.ts'), ocrWorker: resolve(ROOT, 'src/main/reader/ocrWorker.ts') },
        output: { format: 'cjs' }
      }
    }
  })
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) }
}
