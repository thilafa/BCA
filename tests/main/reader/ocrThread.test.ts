import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Worker, type WorkerOptions } from 'node:worker_threads'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReaderFailed } from '../../../src/main/reader/engine'
import { createOcrThread, FREIGHT_DEADLINE_MS, OcrTimeout, READ_DEADLINE_MS, STRIP_DEADLINE_MS, type OcrReply, type OcrRequest, type WorkerLike } from '../../../src/main/reader/ocrThread'
import { createPaddleReader, OCR_FILES, OcrModelsNotLoaded, type Bitmap } from '../../../src/main/reader/paddle'
import type { OcrLine } from '../../../src/main/reader/paddleParse'
import { buildOcrWorker } from './buildOcrWorker'
import { decodePng } from './decodePng'

const IMAGE: Bitmap = { width: 2, height: 1, data: new Uint8Array(8).fill(255) }
const LINE: OcrLine = { text: 'Reward', confidence: 0.9, box: { x: 1, y: 2, w: 30, h: 10 } }

class FakeWorker extends EventEmitter implements WorkerLike {
  posted: OcrRequest[] = []
  terminated = false
  postMessage(request: OcrRequest): void {
    this.posted.push(request)
  }
  reply(reply: OcrReply): void {
    this.emit('message', reply)
  }
  terminate(): Promise<number> {
    this.terminated = true
    return Promise.resolve(0)
  }
  ref(): void {}
  unref(): void {}
}

describe('createOcrThread', () => {
  let workers: FakeWorker[]
  let spawn: ReturnType<typeof vi.fn<(file: string, options: WorkerOptions) => WorkerLike>>
  const thread = () => createOcrThread({ workerFile: 'ocrWorker.js', modelDir: 'models', spawn })
  beforeEach(() => {
    workers = []
    spawn = vi.fn(() => {
      const w = new FakeWorker()
      workers.push(w)
      return w
    })
  })

  it('recognizes in a worker thread started on first use with the model folder, and keeps it for the next reads', async () => {
    const ocr = thread()
    expect(spawn).not.toHaveBeenCalled()
    const first = ocr.recognize(IMAGE)
    expect(spawn).toHaveBeenCalledWith('ocrWorker.js', { workerData: { modelDir: 'models' } })
    const w = workers[0]!
    expect(w.posted[0]!.image).toBe(IMAGE)
    w.reply({ id: w.posted[0]!.id, lines: [LINE] })
    expect(await first).toEqual([LINE])
    const second = ocr.recognize(IMAGE)
    w.reply({ id: w.posted[1]!.id, lines: [] })
    expect(await second).toEqual([])
    expect(spawn).toHaveBeenCalledTimes(1)
  })

  it('runs a freight scan in the same worker: the image and the templates go there, the scan comes back', async () => {
    const ocr = thread()
    const templates = [{ size: 32, width: 0.77, height: 0.16, look: [0] }]
    const scan = ocr.scanFreight(IMAGE, templates)
    const w = workers[0]!
    expect(w.posted[0]).toMatchObject({ image: IMAGE, freight: { templates } })
    w.reply({ id: w.posted[0]!.id, freight: { kind: 'contract', lines: [LINE] } })
    expect(await scan).toEqual({ kind: 'contract', lines: [LINE] })
    // a plain read is still lines
    const read = ocr.recognize(IMAGE)
    w.reply({ id: w.posted[1]!.id, lines: [LINE] })
    expect(await read).toEqual([LINE])
  })

  describe('deadlines (a stalled worker never hangs a SCAN)', () => {
    afterEach(() => vi.useRealTimers())

    it.each([
      ['a read', READ_DEADLINE_MS, (ocr: ReturnType<typeof thread>) => ocr.recognize(IMAGE)],
      ['a strip check', STRIP_DEADLINE_MS, (ocr: ReturnType<typeof thread>) => ocr.recognizeStrip(IMAGE)],
      ['a freight read', FREIGHT_DEADLINE_MS, (ocr: ReturnType<typeof thread>) => ocr.scanFreight(IMAGE, [])]
    ])('%s that gets no answer is rejected after its deadline, and the worker is restarted', async (_, deadline, request) => {
      vi.useFakeTimers()
      const ocr = thread()
      const stalled = request(ocr).catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(deadline - 1)
      expect(workers[0]!.terminated).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      const error = await stalled
      expect(error).toBeInstanceOf(OcrTimeout)
      expect((error as Error).message).toBe('READ TIMED OUT — TRY AGAIN')
      expect(workers[0]!.terminated).toBe(true)
      // the next request gets a new worker and its answer
      const next = ocr.recognize(IMAGE)
      expect(spawn).toHaveBeenCalledTimes(2)
      workers[1]!.reply({ id: workers[1]!.posted[0]!.id, lines: [LINE] })
      expect(await next).toEqual([LINE])
    })

    it('an answer in time clears the deadline', async () => {
      vi.useFakeTimers()
      const ocr = thread()
      const read = ocr.recognizeStrip(IMAGE)
      workers[0]!.reply({ id: workers[0]!.posted[0]!.id, lines: [LINE] })
      expect(await read).toEqual([LINE])
      await vi.advanceTimersByTimeAsync(STRIP_DEADLINE_MS * 2)
      expect(workers[0]!.terminated).toBe(false)
    })
  })

  it('answers each request with its own reply', async () => {
    const ocr = thread()
    const a = ocr.recognize(IMAGE)
    const b = ocr.recognize(IMAGE)
    const w = workers[0]!
    w.reply({ id: w.posted[1]!.id, lines: [LINE] })
    w.reply({ id: w.posted[0]!.id, lines: [] })
    expect(await a).toEqual([])
    expect(await b).toEqual([LINE])
  })

  it('passes on worker errors: a model load failure as OcrModelsNotLoaded with the original error as its cause', async () => {
    const ocr = thread()
    const load = ocr.recognize(IMAGE)
    const read = ocr.recognize(IMAGE)
    const w = workers[0]!
    w.reply({ id: w.posted[0]!.id, error: { stage: 'load', name: 'Error', message: 'protobuf parsing failed', stack: 'Error: protobuf parsing failed\n    at x' } })
    w.reply({ id: w.posted[1]!.id, error: { stage: 'read', name: 'RangeError', message: 'bad dims' } })
    const loadError = await load.catch((e: unknown) => e)
    expect(loadError).toBeInstanceOf(OcrModelsNotLoaded)
    const cause = (loadError as Error).cause as Error
    expect([cause.name, cause.message, cause.stack]).toEqual(['Error', 'protobuf parsing failed', 'Error: protobuf parsing failed\n    at x'])
    const readError = await read.catch((e: unknown) => e)
    expect(readError).not.toBeInstanceOf(OcrModelsNotLoaded)
    expect([(readError as Error).name, (readError as Error).message]).toEqual(['RangeError', 'bad dims'])
  })

  it('a worker that crashes or stops fails its pending reads, and the next read starts a new worker', async () => {
    const ocr = thread()
    const pending = ocr.recognize(IMAGE)
    workers[0]!.emit('error', new Error('worker crashed'))
    await expect(pending).rejects.toThrow('worker crashed')
    expect(workers[0]!.terminated).toBe(true)

    const next = ocr.recognize(IMAGE)
    expect(spawn).toHaveBeenCalledTimes(2)
    workers[1]!.emit('exit', 1)
    await expect(next).rejects.toThrow('the OCR worker stopped (exit code 1)')

    const again = ocr.recognize(IMAGE)
    expect(spawn).toHaveBeenCalledTimes(3)
    workers[2]!.reply({ id: workers[2]!.posted[0]!.id, lines: [LINE] })
    expect(await again).toEqual([LINE])
  })

  it('close lets the reads in progress finish, then stops the worker and takes no more reads', async () => {
    const ocr = thread()
    const read = ocr.recognize(IMAGE)
    const closing = ocr.close()
    await Promise.resolve()
    expect(workers[0]!.terminated).toBe(false)
    workers[0]!.reply({ id: workers[0]!.posted[0]!.id, lines: [LINE] })
    expect(await read).toEqual([LINE])
    expect(await closing).toEqual({ abandonedReads: 0 })
    expect(workers[0]!.terminated).toBe(true)
    await expect(ocr.recognize(IMAGE)).rejects.toThrow('the OCR worker was closed')
    expect(spawn).toHaveBeenCalledTimes(1)
  })

  it('close waits at most closeWaitMs for a read in progress, then stops the worker anyway and says so', async () => {
    vi.useFakeTimers()
    try {
      const ocr = createOcrThread({ workerFile: 'ocrWorker.js', modelDir: 'models', spawn, closeWaitMs: 3000 })
      const read = ocr.recognize(IMAGE).catch((e: unknown) => e)
      let outcome: unknown = null
      const closing = ocr.close().then((o) => (outcome = o))
      await vi.advanceTimersByTimeAsync(2999)
      expect(outcome).toBeNull()
      expect(workers[0]!.terminated).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await closing
      expect(outcome).toEqual({ abandonedReads: 1 })
      expect(workers[0]!.terminated).toBe(true)
      expect(await read).toBeInstanceOf(Error)
    } finally {
      vi.useRealTimers()
    }
  })

  it('close reports no abandoned reads when none was running, and waits 3 s by default', async () => {
    vi.useFakeTimers()
    try {
      const ocr = thread()
      const read = ocr.recognize(IMAGE).catch((e: unknown) => e)
      let outcome: unknown = null
      const closing = ocr.close().then((o) => (outcome = o))
      await vi.advanceTimersByTimeAsync(2999)
      expect(outcome).toBeNull()
      await vi.advanceTimersByTimeAsync(1)
      await closing
      expect(outcome).toEqual({ abandonedReads: 1 })
      await read
      expect(await thread().close()).toEqual({ abandonedReads: 0 })
    } finally {
      vi.useRealTimers()
    }
  })
})

const DICT_YML = `PostProcess:
  character_dict:
  - a
  - b
`

describe('the OCR worker', () => {
  let worker: Awaited<ReturnType<typeof buildOcrWorker>>
  let dir: string
  let threads: Worker[]
  let close: (() => Promise<unknown>)[]
  beforeAll(async () => (worker = await buildOcrWorker()), 60_000)
  afterAll(() => worker?.remove())
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'bca-ocr-worker-'))
    threads = []
    close = []
  })
  afterEach(async () => {
    await Promise.all(close.map((c) => c()))
    rmSync(dir, { recursive: true, force: true })
  })

  const realThread = (modelDir: string) => {
    const ocr = createOcrThread({
      workerFile: worker.file,
      modelDir,
      spawn: (file, options) => {
        const w = new Worker(file, options)
        threads.push(w)
        return w
      }
    })
    close.push(() => ocr.close())
    return ocr
  }

  it('reports models that cannot be loaded from its thread, and the reader says so', async () => {
    writeFileSync(join(dir, OCR_FILES.det), 'not an onnx graph')
    writeFileSync(join(dir, OCR_FILES.rec), 'not an onnx graph')
    writeFileSync(join(dir, OCR_FILES.recConfig), DICT_YML)
    const ocr = realThread(dir)
    const e = await ocr.recognize(IMAGE).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(OcrModelsNotLoaded)
    expect(((e as Error).cause as Error).message).not.toBe('')
    expect(threads).toHaveLength(1)
    expect(threads[0]!.threadId).toBeGreaterThan(0)

    const reader = createPaddleReader({ modelDir: dir, decode: () => IMAGE, recognize: ocr.recognize })
    const failed = await reader.read(new Uint8Array([1]), { locations: [], commodities: [] }).catch((x: unknown) => x)
    expect(failed).toBeInstanceOf(ReaderFailed)
    expect((failed as Error).message).toBe('OCR MODELS COULD NOT BE LOADED')
    expect(threads).toHaveLength(1) // the same worker, which tried to load the models again
  }, 30_000)

  // Runs only where `npm run fetch:ocr` has put the real models in resources/ocr.
  const MODEL_DIR = resolve(__dirname, '../../../resources/ocr')
  const hasModels = Object.values(OCR_FILES).every((f) => existsSync(join(MODEL_DIR, f)))
  it.skipIf(!hasModels)('reads the rendered sample contract in its thread', async () => {
    const png = readFileSync(resolve(__dirname, '../../fixtures/ocr/contract-sample.png'))
    const reader = createPaddleReader({ modelDir: MODEL_DIR, decode: decodePng, recognize: realThread(MODEL_DIR).recognize })
    const raw = await reader.read(png, { locations: [], commodities: [] })
    expect(raw.title).toBe('Covalex Shipping: Local Delivery')
    expect(raw.reward).toBe('184,250')
    expect(threads).toHaveLength(1)
  }, 60_000)
})
