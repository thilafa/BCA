// Fails a packaged build (npm run dist / dist:dir run it first) when the OCR models are missing: they are
// git-ignored, and electron-builder would otherwise ship an installer whose local reader can never work.
//
// Usage: node scripts/check-ocr-models.mjs [model folder, default resources/ocr]
import { existsSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// OCR_FILES in src/main/reader/paddle.ts (tests/main/packaging.test.ts checks the two agree)
const FILES = ['det.onnx', 'rec.onnx', 'rec.yml']
const dir = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'resources', 'ocr'))
const missing = FILES.filter((f) => !existsSync(join(dir, f)) || statSync(join(dir, f)).size === 0)
if (missing.length > 0) {
  console.error(`The OCR models are missing from ${dir}: ${missing.join(', ')}.`)
  console.error('Fetch them with `npm run fetch:ocr` (scripts/fetch-ocr-models.mjs) before building the installer.')
  process.exit(1)
}
