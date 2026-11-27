// Runs OCR (detection, recognition, onnxruntime) in a worker thread, so a read never stalls the main process:
// the LAN server, the log tail and the window keep answering while the models work.
import { Worker, type WorkerOptions } from 'node:worker_threads'
import type { BoxTemplate } from '../../core/reader/freight/boxSize'
import { READ_TIMED_OUT } from '../../shared/protocol'
import type { FreightScan } from './freightScan'
import { OcrModelsNotLoaded, type Bitmap, type LineRecognizer } from './paddle'
import type { OcrLine } from './paddleParse'

/** What the worker is started with. */
export interface OcrWorkerData {
  modelDir: string
}

export interface OcrRequest {
  id: number
  image: Bitmap
  /** a freight scan (freightScan.ts) instead of a plain read, with the owner's taught box sizes */
  freight?: { templates: BoxTemplate[] }
}

/** An error as it crosses the thread boundary; `load` when the models could not be loaded. */
export interface OcrErrorData {
  stage: 'load' | 'read'
  name: string
  message: string
  stack?: string
}

export type OcrReply = { id: number; lines: OcrLine[] } | { id: number; freight: FreightScan } | { id: number; error: OcrErrorData }

/** A recognizer error as an OcrErrorData; for a load failure, its cause. */
export function toErrorData(e: unknown): OcrErrorData {
  const stage = e instanceof OcrModelsNotLoaded ? 'load' : 'read'
  const original = e instanceof OcrModelsNotLoaded ? e.cause : e
  if (!(original instanceof Error)) return { stage, name: 'Error', message: String(original) }
  return { stage, name: original.name, message: original.message, ...(original.stack === undefined ? {} : { stack: original.stack }) }
}

function fromErrorData(data: OcrErrorData): Error {
  const error = new Error(data.message)
  error.name = data.name
  if (data.stack !== undefined) error.stack = data.stack
  return data.stage === 'load' ? new OcrModelsNotLoaded('OCR MODELS COULD NOT BE LOADED', { cause: error }) : error
}

/** The part of a Worker the thread uses; tests pass fakes. */
export interface WorkerLike {
  postMessage(request: OcrRequest): void
  on(event: 'message', listener: (reply: OcrReply) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'exit', listener: (code: number) => void): unknown
  terminate(): Promise<number>
  ref(): void
  unref(): void
}

export interface OcrThreadDeps {
  /** the built worker entry (ocrWorker.ts) */
  workerFile: string
  /** folder holding the model files, opened in the worker */
  modelDir: string
  spawn?(file: string, options: WorkerOptions): WorkerLike
  /** how long close() waits for the reads in progress; default CLOSE_WAIT_MS */
  closeWaitMs?: number
}

/** A read normally takes well under a second; a stuck one must not keep the app from quitting. */
export const CLOSE_WAIT_MS = 3000

/**
 * How long each kind of request may take before the worker is taken as stalled: it is then stopped and restarted,
 * and the request fails with OcrTimeout, so a SCAN never hangs (fix round 2). A crop's read takes 1-3 s, the strip
 * check under 1 s, a freight read (three OCR passes) about 5 s on the owner's PC.
 */
export const READ_DEADLINE_MS = 20_000
export const STRIP_DEADLINE_MS = 5_000
export const FREIGHT_DEADLINE_MS = 20_000

/** The OCR worker did not answer in time; its message is the banner text. */
export class OcrTimeout extends Error {
  override name = 'OcrTimeout'
  constructor() {
    super(READ_TIMED_OUT)
  }
}

export interface OcrThread {
  /** a crop's lines, within READ_DEADLINE_MS */
  recognize: LineRecognizer
  /** a small strip's lines (the freight check), within STRIP_DEADLINE_MS */
  recognizeStrip: LineRecognizer
  /** OCR, the screen type and, for the freight terminal, the whole freight read, in the worker (fix round 1, I9) */
  scanFreight(image: Bitmap, templates: readonly BoxTemplate[]): Promise<FreightScan>
  /** stops the worker; `abandonedReads` counts the reads still running when the wait ran out */
  close(): Promise<{ abandonedReads: number }>
}

/**
 * A recognizer backed by one worker thread, started on first use and kept with its loaded models. A worker
 * that crashes or stops fails its pending reads; the next read starts a new one. close() lets the reads in
 * progress finish first (up to closeWaitMs): stopping a worker while onnxruntime works in it takes the whole
 * process down, so the app closes it only after its state is saved.
 */
export function createOcrThread(deps: OcrThreadDeps): OcrThread {
  const spawn = deps.spawn ?? ((file: string, options: WorkerOptions): WorkerLike => new Worker(file, options))
  const pending = new Map<number, { resolve(reply: OcrReply): void; reject(e: Error): void }>()
  const inFlight = new Set<Promise<unknown>>()
  let worker: WorkerLike | null = null
  let closed = false
  let nextId = 1

  const lines = async (reply: Promise<OcrReply>): Promise<OcrLine[]> => {
    const r = await reply
    if (!('lines' in r)) throw new Error('the OCR worker answered a read with something else')
    return r.lines
  }

  const fail = (w: WorkerLike, error: Error): void => {
    if (worker !== w) return
    worker = null
    void w.terminate().catch(() => undefined)
    for (const p of pending.values()) p.reject(error)
    pending.clear()
  }

  const start = (): WorkerLike => {
    const data: OcrWorkerData = { modelDir: deps.modelDir }
    const w = spawn(deps.workerFile, { workerData: data })
    w.on('message', (reply) => {
      const p = pending.get(reply.id)
      if (!p) return
      pending.delete(reply.id)
      // an idle worker does not keep the process alive
      if (pending.size === 0) w.unref()
      if ('error' in reply) p.reject(fromErrorData(reply.error))
      else p.resolve(reply)
    })
    w.on('error', (e) => fail(w, e))
    w.on('exit', (code) => fail(w, new Error(`the OCR worker stopped (exit code ${code})`)))
    return w
  }

  /** One request, answered within `deadlineMs`; else its worker is stalled: it is stopped (its other requests fail too). */
  const ask = (request: Omit<OcrRequest, 'id'>, deadlineMs: number): Promise<OcrReply> => {
    if (closed) return Promise.reject(new Error('the OCR worker was closed'))
    const read = new Promise<OcrReply>((resolve, reject) => {
      const w = (worker ??= start())
      const id = nextId++
      const timer = setTimeout(() => {
        if (pending.has(id)) fail(w, new OcrTimeout())
      }, deadlineMs)
      const done = (): void => clearTimeout(timer)
      pending.set(id, {
        resolve: (reply) => {
          done()
          resolve(reply)
        },
        reject: (e) => {
          done()
          reject(e)
        }
      })
      w.ref()
      w.postMessage({ id, ...request })
    })
    const settled = read.catch(() => undefined).finally(() => inFlight.delete(settled))
    inFlight.add(settled)
    return read
  }

  return {
    recognize: (image) => lines(ask({ image }, READ_DEADLINE_MS)),
    recognizeStrip: (image) => lines(ask({ image }, STRIP_DEADLINE_MS)),
    scanFreight: async (image, templates) => {
      const reply = await ask({ image, freight: { templates: [...templates] } }, FREIGHT_DEADLINE_MS)
      if (!('freight' in reply)) throw new Error('the OCR worker answered a freight scan with something else')
      return reply.freight
    },
    async close() {
      closed = true
      let timer: ReturnType<typeof setTimeout> | undefined
      const waitOver = new Promise<void>((resolve) => (timer = setTimeout(resolve, deps.closeWaitMs ?? CLOSE_WAIT_MS)))
      await Promise.race([Promise.all(inFlight), waitOver])
      clearTimeout(timer)
      const abandonedReads = inFlight.size
      const w = worker
      worker = null
      for (const p of pending.values()) p.reject(new Error('the OCR worker was closed'))
      pending.clear()
      await w?.terminate()
      return { abandonedReads }
    }
  }
}
