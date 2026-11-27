// One SCAN (Polish 2 §4.1): the freight region is OCR'd locally first; a FREIGHT MANAGER terminal is read as
// freight, anything else as a contract (the configured engine on the contract crop, as before).
import { randomUUID } from 'node:crypto'
import { classifyScreen } from '../../core/reader/freight/parse'
import type { ReadResult } from '../../core/reader/types'
import { CAPTURE_NO_CROP, type ReaderProvider } from '../../shared/protocol'
import type { FreightTemplateStore } from './freightTemplates'
import { readFreightScreen } from './freightRead'
import { failedRead } from './orchestrator'
import type { Bitmap, LineRecognizer } from './paddle'
import type { OcrLine } from './paddleParse'

/** The crops of one captured frame; null where that crop is not calibrated. */
export interface ScanShot {
  contract: Uint8Array | null
  freight: Uint8Array | null
}

export interface ScanDeps {
  readContract(png: Uint8Array): Promise<ReadResult>
  decode(png: Uint8Array): Bitmap
  recognize: LineRecognizer
  /** the OCR models are installed: without them there is no freight read */
  ocrAvailable(): boolean
  templates: Pick<FreightTemplateStore, 'list' | 'remember'>
  provider: () => ReaderProvider
  /** told when the freight read failed and the scan went on as a contract read */
  onFreightError?: (e: unknown) => void
  now?: () => number
  newId?: () => string
  clock?: () => Date
}

/**
 * decode and recognize that remember their last image: the freight probe and the contract read's OCR fallback
 * read the same crop once when there is no freight crop.
 */
export function rememberLastOcr(decode: (png: Uint8Array) => Bitmap, recognize: LineRecognizer): { decode: (png: Uint8Array) => Bitmap; recognize: LineRecognizer } {
  let lastPng: Uint8Array | null = null
  let lastBitmap: Bitmap | null = null
  let lastLines: { img: Bitmap; lines: Promise<OcrLine[]> } | null = null
  return {
    decode(png) {
      if (png !== lastPng || lastBitmap === null) {
        lastBitmap = decode(png)
        lastPng = png
      }
      return lastBitmap
    },
    recognize(img) {
      if (lastLines?.img !== img) {
        const lines = recognize(img)
        lastLines = { img, lines }
        // a failed read is not remembered
        lines.catch(() => {
          if (lastLines?.lines === lines) lastLines = null
        })
      }
      return lastLines.lines
    }
  }
}

/**
 * Reads one SCAN: the freight crop (else the contract crop) through local OCR; a freight terminal gives a freight
 * read (engine OCR, empty contract fields, `freight` set) and its tiles' features are kept for teaching. Anything
 * else, or a freight read that fails, is the contract read of the contract crop.
 */
export async function scanScreen(shot: ScanShot, deps: ScanDeps): Promise<ReadResult> {
  const now = deps.now ?? (() => performance.now())
  const started = now()
  const probe = shot.freight ?? shot.contract
  if (probe && deps.ocrAvailable()) {
    try {
      const img = deps.decode(probe)
      const first = await deps.recognize(img)
      if (classifyScreen(first) === 'freight') {
        const { read, features } = await readFreightScreen(img, first, deps.recognize, deps.templates.list())
        const id = (deps.newId ?? randomUUID)()
        deps.templates.remember(id, features)
        return {
          id,
          at: (deps.clock?.() ?? new Date()).toISOString(),
          engine: 'paddle',
          model: null,
          ms: Math.round(now() - started),
          fields: { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] },
          matchedContractId: null,
          freight: read
        }
      }
    } catch (e) {
      deps.onFreightError?.(e)
    }
  }
  if (!shot.contract) return failedRead(CAPTURE_NO_CROP, deps)
  return deps.readContract(shot.contract)
}
