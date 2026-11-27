// Bundles the OCR worker entry the way electron-vite does for the app (CommonJS, dependencies external), so the
// tests can start it in a real worker thread. The bundle goes under node_modules so it resolves onnxruntime-node.
import { rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'vite'

const ROOT = resolve(__dirname, '../../..')

export async function buildOcrWorker(): Promise<{ file: string; remove(): void }> {
  const outDir = join(ROOT, 'node_modules', '.cache', 'bca-tests', `ocr-worker-${process.pid}-${Date.now()}`)
  await build({
    configFile: false,
    logLevel: 'silent',
    root: ROOT,
    publicDir: false,
    build: {
      ssr: resolve(ROOT, 'src/main/reader/ocrWorker.ts'),
      outDir,
      emptyOutDir: true,
      minify: false,
      rollupOptions: { output: { format: 'cjs', entryFileNames: 'ocrWorker.cjs' } }
    }
  })
  return { file: join(outDir, 'ocrWorker.cjs'), remove: () => rmSync(outDir, { recursive: true, force: true }) }
}
