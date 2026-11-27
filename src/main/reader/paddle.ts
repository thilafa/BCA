// The local reader: PaddleOCR (PP-OCRv5 mobile text detection + English recognition) on onnxruntime-node.
// It needs no key and no network, so every read can fall back to it.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RawRead, Reader } from '../../core/reader/types'
import { ReaderFailed, ReaderTimeout, ReaderUnavailable } from './engine'
import { parseOcrLines, type OcrLine } from './paddleParse'

/** The model files in the model folder, as scripts/fetch-ocr-models.mjs names them. */
export const OCR_FILES = { det: 'det.onnx', rec: 'rec.onnx', recConfig: 'rec.yml' } as const

/** A decoded image: 4 bytes per pixel in B, G, R, A order, rows top to bottom (Electron's toBitmap on Windows). */
export interface Bitmap {
  width: number
  height: number
  data: Uint8Array
}

/** One ONNX model with a single input and output; tests inject fakes. */
export interface OcrModel {
  run(input: Float32Array, dims: number[]): Promise<{ data: Float32Array; dims: readonly number[] }>
}

// detection (PP-OCRv5 det config): ImageNet normalization in BGR order, sides a multiple of 32
const DET_MEAN = [0.485, 0.456, 0.406]
const DET_STD = [0.229, 0.224, 0.225]
/** larger frames are scaled down for detection; a cropped contract panel stays at native resolution */
const DET_MAX_SIDE = 2560
const DB_THRESH = 0.3
const DB_BOX_THRESH = 0.6
const DB_UNCLIP = 1.5
const MIN_BOX_SIDE = 3
/** the note of an OCR read that found no contract field: usually the crop misses the contract panel */
export const NOTHING_RECOGNIZED = 'NOTHING RECOGNIZED — CHECK THE CROP'
// recognition (en_PP-OCRv5 rec config): 48 px high strips, at least 320 wide, normalized to -1..1
const REC_HEIGHT = 48
const REC_MIN_WIDTH = 320
const REC_MAX_WIDTH = 3200

/**
 * The character list from the recognizer's config (`PostProcess.character_dict`, one YAML scalar per line).
 * Class 0 is the CTC blank, class i is list[i - 1]; a class after the list is a space.
 */
export function parseCharacterDict(yml: string): string[] {
  const lines = yml.split(/\r?\n/)
  const start = lines.findIndex((l) => /^\s*character_dict:\s*$/.test(l))
  if (start < 0) throw new Error('the recognition config has no character_dict')
  const out: string[] = []
  for (const l of lines.slice(start + 1)) {
    const m = /^\s*- (.*)$/.exec(l)
    if (!m) break
    const v = m[1]!
    if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) out.push(v.slice(1, -1).replace(/''/g, "'"))
    else if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) out.push(JSON.parse(v) as string)
    else out.push(v)
  }
  if (out.length === 0) throw new Error('the recognition config has an empty character_dict')
  return out
}

/** Greedy CTC decoding: best class per step, repeats collapsed, blanks dropped; confidence is the mean kept probability. */
export function ctcDecode(probs: Float32Array, steps: number, classes: number, dict: string[]): { text: string; confidence: number } {
  let text = ''
  let sum = 0
  let kept = 0
  let prev = -1
  for (let t = 0; t < steps; t++) {
    let best = 0
    let bestP = -Infinity
    for (let c = 0; c < classes; c++) {
      const p = probs[t * classes + c]!
      if (p > bestP) {
        bestP = p
        best = c
      }
    }
    if (best !== 0 && best !== prev) {
      text += best <= dict.length ? dict[best - 1]! : ' '
      sum += bestP
      kept++
    }
    prev = best
  }
  return { text, confidence: kept > 0 ? sum / kept : 0 }
}

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/**
 * DB post-processing for upright screen text: connected regions of the probability map above the threshold,
 * kept when their mean probability passes the box threshold, as rectangles grown by the unclip distance
 * (area * ratio / perimeter, as PaddleOCR does for its shrunk training regions).
 */
export function detectBoxes(prob: Float32Array, width: number, height: number): Box[] {
  const seen = new Uint8Array(width * height)
  const stack: number[] = []
  const boxes: Box[] = []
  for (let start = 0; start < prob.length; start++) {
    if (seen[start] || prob[start]! <= DB_THRESH) continue
    let minX = width
    let minY = height
    let maxX = -1
    let maxY = -1
    let sum = 0
    let count = 0
    seen[start] = 1
    stack.push(start)
    while (stack.length > 0) {
      const i = stack.pop()!
      const x = i % width
      const y = (i - x) / width
      sum += prob[i]!
      count++
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      for (const n of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, y > 0 ? i - width : -1, y < height - 1 ? i + width : -1]) {
        if (n >= 0 && !seen[n] && prob[n]! > DB_THRESH) {
          seen[n] = 1
          stack.push(n)
        }
      }
    }
    const w = maxX - minX + 1
    const h = maxY - minY + 1
    if (Math.min(w, h) < MIN_BOX_SIDE || sum / count < DB_BOX_THRESH) continue
    const d = (w * h * DB_UNCLIP) / (2 * (w + h))
    boxes.push({ x: minX - d, y: minY - d, w: w + 2 * d, h: h + 2 * d })
  }
  return boxes
}

/** Bilinear sample of channel `c` (0 = B, 1 = G, 2 = R) at a fractional pixel position, clamped to the image. */
function sample(img: Bitmap, x: number, y: number, c: number): number {
  const fx = Math.min(Math.max(x, 0), img.width - 1)
  const fy = Math.min(Math.max(y, 0), img.height - 1)
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const x1 = Math.min(x0 + 1, img.width - 1)
  const y1 = Math.min(y0 + 1, img.height - 1)
  const ax = fx - x0
  const ay = fy - y0
  const at = (px: number, py: number): number => img.data[(py * img.width + px) * 4 + c]!
  const top = at(x0, y0) * (1 - ax) + at(x1, y0) * ax
  const bottom = at(x0, y1) * (1 - ax) + at(x1, y1) * ax
  return top * (1 - ay) + bottom * ay
}

/**
 * The region (sx, sy, sw, sh) of `img` resized to w x h into a 1x3xHxW tensor (BGR planes), each value mapped
 * by `norm(value 0..1, channel)`; columns from `w` to `padTo` stay 0.
 */
function toTensor(img: Bitmap, region: Box, w: number, h: number, padTo: number, norm: (v: number, c: number) => number): Float32Array {
  const out = new Float32Array(3 * h * padTo)
  const plane = h * padTo
  const kx = region.w / w
  const ky = region.h / h
  for (let y = 0; y < h; y++) {
    const srcY = region.y + (y + 0.5) * ky - 0.5
    for (let x = 0; x < w; x++) {
      const srcX = region.x + (x + 0.5) * kx - 0.5
      for (let c = 0; c < 3; c++) out[c * plane + y * padTo + x] = norm(sample(img, srcX, srcY, c) / 255, c)
    }
  }
  return out
}

/** Every text line in the image, top to bottom: detection, then recognition of each detected box. */
export async function recognizeLines(img: Bitmap, models: { det: OcrModel; rec: OcrModel }, dict: string[]): Promise<OcrLine[]> {
  const scale = Math.min(1, DET_MAX_SIDE / Math.max(img.width, img.height))
  const detW = Math.max(32, Math.round((img.width * scale) / 32) * 32)
  const detH = Math.max(32, Math.round((img.height * scale) / 32) * 32)
  const whole = { x: 0, y: 0, w: img.width, h: img.height }
  const detInput = toTensor(img, whole, detW, detH, detW, (v, c) => (v - DET_MEAN[c]!) / DET_STD[c]!)
  const det = await models.det.run(detInput, [1, 3, detH, detW])

  const sx = img.width / detW
  const sy = img.height / detH
  const boxes = detectBoxes(det.data, detW, detH)
    .map((b) => {
      const x = Math.max(0, b.x * sx)
      const y = Math.max(0, b.y * sy)
      return { x, y, w: Math.min(img.width, (b.x + b.w) * sx) - x, h: Math.min(img.height, (b.y + b.h) * sy) - y }
    })
    .sort((a, b) => a.y - b.y || a.x - b.x)

  const lines: OcrLine[] = []
  for (const box of boxes) {
    const w = Math.min(REC_MAX_WIDTH, Math.max(1, Math.ceil((REC_HEIGHT * box.w) / box.h)))
    const padTo = Math.max(REC_MIN_WIDTH, w)
    const input = toTensor(img, box, w, REC_HEIGHT, padTo, (v) => (v - 0.5) / 0.5)
    const out = await models.rec.run(input, [1, 3, REC_HEIGHT, padTo])
    const [, steps, classes] = out.dims as [number, number, number]
    const { text, confidence } = ctcDecode(out.data, steps, classes, dict)
    if (text.trim() !== '') lines.push({ text, confidence, box })
  }
  return lines
}

/**
 * The onnxruntime session options. Memory is kept down for a long-running app: the CPU memory arena (which
 * keeps its peak allocation for the process lifetime) and memory patterns (planned per input shape; the
 * recognizer's input width varies with every text line) are off. Errors-only logging: the exported graphs
 * carry unused initializers that otherwise log a warning each.
 */
export const OCR_SESSION_OPTIONS = { logSeverityLevel: 3, enableCpuMemArena: false, enableMemPattern: false } as const

/** onnxruntime-node, loaded on first use so the app starts (and tests run) without touching the native module. */
export async function onnxModel(file: string): Promise<OcrModel> {
  const ort = await import('onnxruntime-node')
  const session = await ort.InferenceSession.create(file, OCR_SESSION_OPTIONS)
  const inputName = session.inputNames[0]!
  const outputName = session.outputNames[0]!
  return {
    async run(input, dims) {
      const result = await session.run({ [inputName]: new ort.Tensor('float32', input, dims) })
      const out = result[outputName]!
      return { data: out.data as Float32Array, dims: out.dims }
    }
  }
}

/** Detection and recognition of every text line in a bitmap; the app runs it in a worker thread (ocrThread.ts). */
export type LineRecognizer = (img: Bitmap) => Promise<OcrLine[]>

/** The OCR models could not be loaded; `cause` is the original error. */
export class OcrModelsNotLoaded extends Error {
  override name = 'OcrModelsNotLoaded'
}

/**
 * recognizeLines with the models of `modelDir`, loaded on first use and kept. A failed load is not kept: the
 * next call tries again (e.g. after the models are fetched anew).
 */
export function createModelRecognizer(modelDir: string, loadModel: (file: string) => Promise<OcrModel> = onnxModel): LineRecognizer {
  const path = (f: string): string => join(modelDir, f)
  let loading: Promise<{ det: OcrModel; rec: OcrModel; dict: string[] }> | null = null
  const models = (): Promise<{ det: OcrModel; rec: OcrModel; dict: string[] }> => {
    loading ??= (async () => {
      const dict = parseCharacterDict(readFileSync(path(OCR_FILES.recConfig), 'utf8'))
      // both loads settle before a failure is reported: nothing is left running in onnxruntime
      const [det, rec] = await Promise.allSettled([loadModel(path(OCR_FILES.det)), loadModel(path(OCR_FILES.rec))])
      if (det.status === 'rejected') throw det.reason
      if (rec.status === 'rejected') throw rec.reason
      return { det: det.value, rec: rec.value, dict }
    })()
    loading.catch(() => (loading = null))
    return loading
  }
  return async (img) => {
    let loaded: Awaited<ReturnType<typeof models>>
    try {
      loaded = await models()
    } catch (e) {
      throw new OcrModelsNotLoaded('OCR MODELS COULD NOT BE LOADED', { cause: e })
    }
    return recognizeLines(img, loaded, loaded.dict)
  }
}

export interface PaddleDeps {
  /** folder holding OCR_FILES */
  modelDir: string
  /** PNG to a BGRA bitmap; the app uses Electron's nativeImage */
  decode(png: Uint8Array): Bitmap
  /** the app passes its OCR worker thread's recognizer, tests createModelRecognizer with fake models */
  recognize: LineRecognizer
}

export function createPaddleReader(deps: PaddleDeps): Reader {
  const installed = (): boolean => Object.values(OCR_FILES).every((f) => existsSync(join(deps.modelDir, f)))

  return {
    id: 'paddle',
    available: async () => installed(),
    async read(png): Promise<RawRead> {
      if (!installed()) throw new ReaderUnavailable('OCR MODELS ARE NOT INSTALLED')
      // the original error is kept as the cause for the main-process log: local paths and runtime messages only, no secrets
      let raw: RawRead
      try {
        const img = deps.decode(png)
        if (img.width === 0 || img.height === 0) throw new Error('empty image')
        raw = parseOcrLines(await deps.recognize(img))
      } catch (e) {
        if (e instanceof OcrModelsNotLoaded) throw new ReaderFailed('OCR MODELS COULD NOT BE LOADED', { cause: e.cause })
        // the worker stalled and was restarted (ocrThread's OcrTimeout, told by name: ocrThread imports this file)
        if (e instanceof Error && e.name === 'OcrTimeout') throw new ReaderTimeout(e.message)
        throw new ReaderFailed('OCR COULD NOT READ THE IMAGE', { cause: e })
      }
      // a read with fields but no objective is noted for every engine (see readNotes)
      const found = [raw.title, raw.issuer, raw.reward, raw.maxBoxSize].some((v) => v !== null) || raw.objectives.length > 0
      return found ? raw : { ...raw, note: NOTHING_RECOGNIZED }
    }
  }
}
