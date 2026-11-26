// Downloads the PaddleOCR models the local contract reader uses into resources/ocr/ (git-ignored; the
// installer packages them). Every URL is pinned to a commit of an official PaddlePaddle Hugging Face
// repository and every file is checked against its size and SHA-256 before it is kept. The files are model
// data (ONNX graphs and a YAML config): nothing downloaded is ever executed.
//
// Usage: node scripts/fetch-ocr-models.mjs   (or npm run fetch:ocr)
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'resources', 'ocr')
const DET = 'https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx/resolve/e6f4fa85f00e168c862bc462aebca69eef9b3d3d'
const REC = 'https://huggingface.co/PaddlePaddle/en_PP-OCRv5_mobile_rec_onnx/resolve/3fafbc3b5dcf93dd72add9f48368be8a3a2cd33b'

/** name in resources/ocr (see OCR_FILES in src/main/reader/paddle.ts), pinned source, expected size and SHA-256 */
const FILES = [
  { name: 'det.onnx', url: `${DET}/inference.onnx`, size: 4826518, sha256: 'a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d' },
  { name: 'rec.onnx', url: `${REC}/inference.onnx`, size: 7848423, sha256: 'b5f833dfc5d0eb71da397b4efa06ebeee9b431b690a47d6af40d77d8eabc557f' },
  { name: 'rec.yml', url: `${REC}/inference.yml`, size: 3964, sha256: '27e91d0582f40168aa218303c76e184bc78fa7a5d105aad0cfbad8458b441067' }
]

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
const verified = (buf, file) => buf.length === file.size && sha256(buf) === file.sha256

async function fetchFile(file) {
  const target = join(OUT, file.name)
  if (existsSync(target) && verified(await readFile(target), file)) {
    console.log(`ok       ${file.name} (already present)`)
    return
  }
  const res = await fetch(file.url, { redirect: 'follow' })
  if (!res.ok) throw new Error(`${file.name}: HTTP ${res.status} from ${file.url}`)
  // refuse a wrong size before reading the body; the hash below is still the real check
  const length = res.headers.get('content-length')
  if (length !== null && Number(length) !== file.size) {
    await res.body?.cancel()
    throw new Error(`${file.name}: the server announced ${length} bytes; expected ${file.size}`)
  }
  const buf = Buffer.from(await res.arrayBuffer())
  if (!verified(buf, file)) {
    throw new Error(`${file.name}: got ${buf.length} bytes with SHA-256 ${sha256(buf)}; expected ${file.size} bytes with ${file.sha256}`)
  }
  const temp = `${target}.download`
  await writeFile(temp, buf)
  await rename(temp, target)
  console.log(`fetched  ${file.name} (${buf.length} bytes, sha256 ${file.sha256})`)
}

await mkdir(OUT, { recursive: true })
try {
  for (const file of FILES) await fetchFile(file)
} catch (e) {
  for (const file of FILES) await rm(join(OUT, `${file.name}.download`), { force: true })
  console.error(`fetch-ocr-models: ${e instanceof Error ? e.message : String(e)}`)
  process.exit(1)
}
