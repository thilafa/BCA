// The OCR worker thread's entry (built to out/main/ocrWorker.js): loads the models once and answers each
// request with the recognized lines, or a freight scan (freightScan.ts: the terminal's whole read, so its pixel
// work never runs on the main process), or the error.
import { parentPort, workerData } from 'node:worker_threads'
import { scanForFreight } from './freightScan'
import { toErrorData, type OcrReply, type OcrRequest, type OcrWorkerData } from './ocrThread'
import { createModelRecognizer } from './paddle'

const port = parentPort!
const recognize = createModelRecognizer((workerData as OcrWorkerData).modelDir)

port.on('message', ({ id, image, freight }: OcrRequest) => {
  const fail = (e: unknown): void => port.postMessage({ id, error: toErrorData(e) } satisfies OcrReply)
  if (freight) {
    scanForFreight(image, recognize, freight.templates).then((scan) => port.postMessage({ id, freight: scan } satisfies OcrReply), fail)
    return
  }
  recognize(image).then((lines) => port.postMessage({ id, lines } satisfies OcrReply), fail)
})
