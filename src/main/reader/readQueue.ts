import { MAX_QUEUED_CAPTURES, READ_QUEUE_FULL, type ReadQueueStatus } from '../../shared/protocol'
import type { ReadOutcome } from '../server'
import { READ_FAILED } from '../server'

export interface ReadQueueOptions<S> {
  capture(): Promise<{ shot: S } | { error: string }>
  read(shot: S): Promise<ReadOutcome>
  /** a failed result for capture errors, throws and a full queue */
  failed(error: string): ReadOutcome
  /** the shutter: called once per successful capture */
  onTaken(): void
  onChange(status: ReadQueueStatus): void
  now?: () => number
  max?: number
}

export interface ReadQueue {
  /** captures now (serialized with other captures), then reads in FIFO order; resolves with this capture's outcome */
  request(): Promise<ReadOutcome>
  readonly status: ReadQueueStatus
}

/**
 * Capture now, read later: every request takes its screenshot at once (one capture at a time), then the shots are
 * read one by one in the order they were taken. Which contract a read targets is the caller's business.
 */
export function createReadQueue<S>(opts: ReadQueueOptions<S>): ReadQueue {
  const max = opts.max ?? MAX_QUEUED_CAPTURES
  const now = opts.now ?? Date.now
  const iso = (): string => new Date(now()).toISOString()
  const fifo: { shot: S; resolve: (o: ReadOutcome) => void }[] = []
  let inFlight = 0
  let reading = false
  let captureChain: Promise<unknown> = Promise.resolve()
  let status: ReadQueueStatus = { reading: false, waiting: 0, capturedAt: null, fullAt: null, failed: null }

  // a throwing listener must never corrupt queue state or jam the chain
  const publish = (patch: Partial<ReadQueueStatus> = {}): void => {
    status = { ...status, reading, waiting: fifo.length, ...patch }
    try {
      opts.onChange(status)
    } catch {
      // ignored
    }
  }

  const failedOutcome = (error: string): ReadOutcome => {
    try {
      return { ...opts.failed(error), error }
    } catch {
      return { result: undefined as never, error }
    }
  }

  const drain = async (): Promise<void> => {
    if (reading) return
    reading = true
    try {
      while (fifo.length > 0) {
        const next = fifo.shift()!
        publish()
        let outcome: ReadOutcome
        try {
          outcome = await opts.read(next.shot)
        } catch {
          outcome = failedOutcome(READ_FAILED)
        }
        next.resolve(outcome)
      }
    } finally {
      reading = false
      publish()
    }
  }

  const takeShot = async (): Promise<{ shot: S } | { error: string }> => {
    try {
      return await opts.capture()
    } catch {
      return { error: READ_FAILED }
    }
  }

  const captureOne = async (resolve: (o: ReadOutcome) => void): Promise<void> => {
    const taken = await takeShot()
    inFlight--
    if ('error' in taken) {
      publish({ failed: { error: taken.error, at: iso() } })
      resolve(failedOutcome(taken.error))
      return
    }
    try {
      opts.onTaken()
    } catch {
      // the shutter failing must not lose the capture
    }
    fifo.push({ shot: taken.shot, resolve })
    publish({ capturedAt: iso() })
    void drain().catch(() => {})
  }

  return {
    get status() {
      return status
    },
    request(): Promise<ReadOutcome> {
      if (fifo.length + inFlight >= max) {
        publish({ fullAt: iso() })
        return Promise.resolve(failedOutcome(READ_QUEUE_FULL))
      }
      inFlight++
      return new Promise<ReadOutcome>((resolve) => {
        captureChain = captureChain.then(() => captureOne(resolve)).catch(() => {})
      })
    },
  }
}
