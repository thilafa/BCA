import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReaderFailed, ReaderTimeout, ReaderUnavailable } from '../../../src/main/reader/engine'
import { OcrTimeout } from '../../../src/main/reader/ocrThread'
import {
  createModelRecognizer,
  createPaddleReader,
  ctcDecode,
  detectBoxes,
  OCR_FILES,
  parseCharacterDict,
  recognizeLines,
  type Bitmap,
  type OcrModel
} from '../../../src/main/reader/paddle'
import { decodePng } from './decodePng'

const DICT_YML = `Global:
  model_name: en_PP-OCRv5_mobile_rec
PostProcess:
  name: CTCLabelDecode
  character_dict:
  - '0'
  - '1'
  - '4'
  - '2'
  - '5'
  - '8'
  - R
  - e
  - w
  - a
  - r
  - d
  - ','
  - ''''
  - \\
  - '#'
`
const DICT = parseCharacterDict(DICT_YML)
const SPACE = DICT.length + 1
const CLASSES = DICT.length + 2 // blank first, space last

/** a white bitmap (BGRA) */
const bitmap = (width: number, height: number): Bitmap => ({ width, height, data: new Uint8Array(width * height * 4).fill(255) })

/** CTC probabilities spelling `text`: one confident step per character, a blank after each */
function spell(text: string): { data: Float32Array; dims: number[] } {
  const steps = text.length * 2
  const data = new Float32Array(steps * CLASSES)
  ;[...text].forEach((ch, i) => {
    const cls = ch === ' ' ? SPACE : DICT.indexOf(ch) + 1
    data[i * 2 * CLASSES + cls] = 0.9
    data[(i * 2 + 1) * CLASSES] = 1
  })
  return { data, dims: [1, steps, CLASSES] }
}

/** a detector that reports the given det-space rectangles [x0, y0, x1, y1] as text */
function fakeDet(rects: [number, number, number, number][]): OcrModel & { dims: number[][] } {
  const dims: number[][] = []
  return {
    dims,
    run: async (input, d) => {
      dims.push(d)
      expect(input.length).toBe(d.reduce((a, b) => a * b, 1))
      const [, , h, w] = d as [number, number, number, number]
      const prob = new Float32Array(h * w)
      for (const [x0, y0, x1, y1] of rects) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) prob[y * w + x] = 0.9
      return { data: prob, dims: [1, 1, h, w] }
    }
  }
}

function fakeRec(texts: string[]): OcrModel & { dims: number[][] } {
  const dims: number[][] = []
  let i = 0
  return { dims, run: async (_input, d) => (dims.push(d), spell(texts[i++] ?? '')) }
}

describe('parseCharacterDict', () => {
  it('reads the character list of the model config, unquoting YAML scalars', () => {
    expect(DICT).toEqual(['0', '1', '4', '2', '5', '8', 'R', 'e', 'w', 'a', 'r', 'd', ',', "'", '\\', '#'])
  })

  it('rejects a config without a character list', () => {
    expect(() => parseCharacterDict('Global:\n  model_name: x\n')).toThrow()
  })
})

describe('ctcDecode', () => {
  it('collapses repeats, drops blanks and averages the kept probabilities', () => {
    // steps: R R blank e e w -> "Rew"
    const steps = [7, 7, 0, 8, 8, 9]
    const data = new Float32Array(steps.length * CLASSES)
    steps.forEach((cls, t) => (data[t * CLASSES + cls] = cls === 9 ? 0.6 : 1))
    const out = ctcDecode(data, steps.length, CLASSES, DICT)
    expect(out.text).toBe('Rew')
    expect(out.confidence).toBeCloseTo((1 + 1 + 0.6) / 3)
  })

  it('maps the class after the dictionary to a space; nothing read is empty with zero confidence', () => {
    expect(ctcDecode(spell('Rew ard').data, 14, CLASSES, DICT).text).toBe('Rew ard')
    expect(ctcDecode(new Float32Array(3 * CLASSES).fill(0).map((_, i) => (i % CLASSES === 0 ? 1 : 0)), 3, CLASSES, DICT)).toEqual({ text: '', confidence: 0 })
  })
})

describe('detectBoxes', () => {
  it('turns connected regions above the threshold into expanded boxes, dropping weak and tiny ones', () => {
    const w = 64
    const h = 32
    const prob = new Float32Array(w * h)
    const fill = (x0: number, y0: number, x1: number, y1: number, p: number) => {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) prob[y * w + x] = p
    }
    fill(10, 10, 29, 13, 0.9) // text: 20 x 4
    fill(40, 10, 59, 13, 0.4) // above the binarize threshold, below the box threshold
    fill(5, 25, 5, 26, 0.9) // 1 x 2: too small
    const boxes = detectBoxes(prob, w, h)
    expect(boxes).toHaveLength(1)
    const d = (20 * 4 * 1.5) / (2 * (20 + 4)) // DB unclip distance
    expect(boxes[0]!.x).toBeCloseTo(10 - d)
    expect(boxes[0]!.w).toBeCloseTo(20 + 2 * d)
    expect(boxes[0]!.y).toBeCloseTo(10 - d)
    expect(boxes[0]!.h).toBeCloseTo(4 + 2 * d)
  })
})

describe('recognizeLines', () => {
  it('normalizes the detector input (BGR, ImageNet mean/std, sides a multiple of 32) and maps boxes back to the image', async () => {
    const det = fakeDet([[20, 20, 200, 35]])
    const rec = fakeRec(['Reward 184,250'])
    const lines = await recognizeLines(bitmap(300, 90), { det, rec }, DICT)

    expect(det.dims).toEqual([[1, 3, 96, 288]])
    expect(lines).toHaveLength(1)
    expect(lines[0]!.text).toBe('Reward 184,250')
    expect(lines[0]!.confidence).toBeCloseTo(0.9)
    // det space 288 wide -> image 300 wide
    const sx = 300 / 288
    expect(lines[0]!.box.x).toBeLessThan(20 * sx)
    expect(lines[0]!.box.x + lines[0]!.box.w).toBeGreaterThan(200 * sx)
    expect(lines[0]!.box.x + lines[0]!.box.w).toBeLessThanOrEqual(300)
    // the recognizer gets a 48 px high strip, at least 320 wide
    expect(rec.dims[0]![0]).toBe(1)
    expect(rec.dims[0]![1]).toBe(3)
    expect(rec.dims[0]![2]).toBe(48)
    expect(rec.dims[0]![3]).toBeGreaterThanOrEqual(320)
  })

  it('feeds the detector BGR channels normalized with the ImageNet mean and std', async () => {
    let input: Float32Array | null = null
    const det: OcrModel = {
      run: async (x, d) => {
        input = x
        return { data: new Float32Array(d[2]! * d[3]!), dims: [1, 1, d[2]!, d[3]!] }
      }
    }
    const img: Bitmap = { width: 32, height: 32, data: new Uint8Array(32 * 32 * 4) }
    for (let i = 0; i < 32 * 32; i++) img.data.set([255, 0, 0, 255], i * 4) // pure blue (BGRA)
    expect(await recognizeLines(img, { det, rec: fakeRec([]) }, DICT)).toEqual([])
    const plane = 32 * 32
    expect(input![0]).toBeCloseTo((1 - 0.485) / 0.229) // B
    expect(input![plane]).toBeCloseTo((0 - 0.456) / 0.224) // G
    expect(input![2 * plane]).toBeCloseTo((0 - 0.406) / 0.225) // R
  })

  it('reads boxes top to bottom and drops empty readings', async () => {
    const det = fakeDet([
      [20, 60, 120, 75],
      [20, 10, 200, 25],
      [180, 60, 260, 75]
    ])
    const rec = fakeRec(['Reward', '', '184,250'])
    const lines = await recognizeLines(bitmap(320, 96), { det, rec }, DICT)
    expect(lines.map((l) => l.text)).toEqual(['Reward', '184,250'])
  })
})

describe('createPaddleReader', () => {
  let dir: string
  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'bca-ocr-'))))
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const install = () => {
    writeFileSync(join(dir, OCR_FILES.det), 'det')
    writeFileSync(join(dir, OCR_FILES.rec), 'rec')
    writeFileSync(join(dir, OCR_FILES.recConfig), DICT_YML)
  }
  const reader = (loadModel: (file: string) => Promise<OcrModel>) =>
    createPaddleReader({ modelDir: dir, decode: () => bitmap(320, 96), recognize: createModelRecognizer(dir, loadModel) })

  it('is unavailable without the model files and says so when asked to read', async () => {
    const loadModel = vi.fn()
    const r = reader(loadModel)
    expect(r.id).toBe('paddle')
    expect(await r.available()).toBe(false)
    await expect(r.read(new Uint8Array(), { locations: [], commodities: [] })).rejects.toBeInstanceOf(ReaderUnavailable)
    expect(loadModel).not.toHaveBeenCalled()
  })

  it('reads a contract with the installed models, loading them once', async () => {
    install()
    const det = fakeDet([[20, 10, 200, 25]])
    const loadModel = vi.fn(async (file: string) => (file.endsWith(OCR_FILES.det) ? det : fakeRec(['Reward 184,250', 'Reward 1,250'])))
    const r = reader(loadModel)
    expect(await r.available()).toBe(true)
    const raw = await r.read(new Uint8Array([1]), { locations: [], commodities: [] })
    expect(raw.reward).toBe('184,250')
    expect(raw.model).toBeUndefined()
    await r.read(new Uint8Array([1]), { locations: [], commodities: [] })
    expect(loadModel).toHaveBeenCalledTimes(2) // det and rec, once each
  })

  it('says so when nothing was recognized', async () => {
    install()
    const r = reader(async (file) => (file.endsWith(OCR_FILES.det) ? fakeDet([]) : fakeRec([])))
    const raw = await r.read(new Uint8Array([1]), { locations: [], commodities: [] })
    expect(raw).toMatchObject({ title: null, reward: null, objectives: [], note: 'NOTHING RECOGNIZED — CHECK THE CROP' })
  })

  it('a read with fields but no objective has no engine note (the read notes cover every engine)', async () => {
    install()
    const r = reader(async (file) => (file.endsWith(OCR_FILES.det) ? fakeDet([[20, 10, 200, 25]]) : fakeRec(['Reward 184,250'])))
    const raw = await r.read(new Uint8Array([1]), { locations: [], commodities: [] })
    expect(raw).toMatchObject({ reward: '184,250', objectives: [] })
    expect(raw.note).toBeUndefined()
  })

  it('a model that fails to load is ReaderFailed with the original error as its cause, and the next read tries again', async () => {
    install()
    const bad = new Error('bad model')
    const loadModel = vi.fn(async (): Promise<OcrModel> => Promise.reject(bad))
    const r = reader(loadModel)
    const first = await r.read(new Uint8Array([1]), { locations: [], commodities: [] }).catch((e: unknown) => e)
    expect(first).toBeInstanceOf(ReaderFailed)
    expect((first as Error).message).toBe('OCR MODELS COULD NOT BE LOADED')
    expect((first as Error).cause).toBe(bad)
    await expect(r.read(new Uint8Array([1]), { locations: [], commodities: [] })).rejects.toBeInstanceOf(ReaderFailed)
    expect(loadModel.mock.calls.length).toBeGreaterThan(2)
  })

  it('a failed load is reported only once the other model has finished loading', async () => {
    install()
    let recLoaded = false
    const loadModel = async (file: string): Promise<OcrModel> => {
      if (file.endsWith(OCR_FILES.det)) throw new Error('bad det')
      await new Promise((r) => setTimeout(r, 20))
      recLoaded = true
      return fakeRec([])
    }
    await expect(reader(loadModel).read(new Uint8Array([1]), { locations: [], commodities: [] })).rejects.toBeInstanceOf(ReaderFailed)
    expect(recLoaded).toBe(true)
  })

  it('an image that cannot be decoded is ReaderFailed', async () => {
    install()
    const r = createPaddleReader({
      modelDir: dir,
      decode: () => ({ width: 0, height: 0, data: new Uint8Array() }),
      recognize: createModelRecognizer(dir, async () => fakeDet([]))
    })
    await expect(r.read(new Uint8Array([1]), { locations: [], commodities: [] })).rejects.toBeInstanceOf(ReaderFailed)
  })

  it('a stalled OCR worker is ReaderTimeout, READ TIMED OUT — TRY AGAIN', async () => {
    install()
    const r = createPaddleReader({ modelDir: dir, decode: () => bitmap(320, 96), recognize: () => Promise.reject(new OcrTimeout()) })
    const e = await r.read(new Uint8Array([1]), { locations: [], commodities: [] }).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(ReaderTimeout)
    expect((e as Error).message).toBe('READ TIMED OUT — TRY AGAIN')
  })

  it('a recognition error is ReaderFailed with that error as its cause', async () => {
    install()
    const broken = new Error('session run failed')
    const r = createPaddleReader({ modelDir: dir, decode: () => bitmap(320, 96), recognize: () => Promise.reject(broken) })
    const e = await r.read(new Uint8Array([1]), { locations: [], commodities: [] }).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(ReaderFailed)
    expect((e as Error).message).toBe('OCR COULD NOT READ THE IMAGE')
    expect((e as Error).cause).toBe(broken)
  })
})

// Runs only where `npm run fetch:ocr` has put the real models in resources/ocr.
const MODEL_DIR = resolve(__dirname, '../../../resources/ocr')
const hasModels = Object.values(OCR_FILES).every((f) => existsSync(join(MODEL_DIR, f)))

describe.skipIf(!hasModels)('PaddleOCR with the real models', () => {
  it('reads the rendered sample contract', async () => {
    const png = readFileSync(resolve(__dirname, '../../fixtures/ocr/contract-sample.png'))
    const r = createPaddleReader({ modelDir: MODEL_DIR, decode: decodePng, recognize: createModelRecognizer(MODEL_DIR) })
    const raw = await r.read(png, { locations: [], commodities: [] })
    expect(raw.title).toBe('Covalex Shipping: Local Delivery')
    expect(raw.issuer).toBe('Covalex Independent Contractors')
    expect(raw.reward).toBe('184,250')
    expect(raw.maxBoxSize).toBe('16')
    expect(raw.objectives).toEqual([{ commodity: 'Agricium', scu: '0/64', pickup: null, pickups: [{ location: 'Baijini Point', scu: null }], destination: 'Seraphim Station' }])
  }, 30_000)
})
