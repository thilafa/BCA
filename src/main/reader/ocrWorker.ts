// The OCR worker thread's entry (built to out/main/ocrWorker.js): loads the models once and answers each
// request with the recognized lines or the error.
import { parentPort, workerData } from 'node:worker_threads'
import { toErrorData, type OcrReply, type OcrRequest, type OcrWorkerData } from './ocrThread'
import { createModelRecognizer } from './paddle'

const port = parentPort!
const recognize = createModelRecognizer((workerData as OcrWorkerData).modelDir)

port.on('message', ({ id, image }: OcrRequest) => {
  recognize(image).then(
    (lines) => port.postMessage({ id, lines } satisfies OcrReply),
    (e: unknown) => port.postMessage({ id, error: toErrorData(e) } satisfies OcrReply)
  )
})
