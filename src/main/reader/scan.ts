// One SCAN (Polish 2 §4.1, fix round 1 M3/I9). With a freight crop, a cheap OCR of its top strip (where the
// terminal's title and panel labels are) decides whether the terminal is on screen. Without one, only a contract
// read that runs OCR anyway (the OCR reader) looks for it, in that same pass. The freight read itself (the larger
// panel pass and the thumbnails) runs in the OCR worker. Anything else is the contract read, as before.
import { randomUUID } from 'node:crypto'
import type { BoxTemplate } from '../../core/reader/freight/boxSize'
import { classifyScreen } from '../../core/reader/freight/parse'
import type { ThumbFeatures } from '../../core/reader/freight/thumb'
import type { ReadResult } from '../../core/reader/types'
import { CAPTURE_NO_CROP, READ_TIMED_OUT, type ReaderProvider } from '../../shared/protocol'
import { scaleRegion } from '../../core/reader/freight/thumb'
import { OcrTimeout } from './ocrThread'
import type { FreightScan } from './freightScan'
import { failedRead } from './orchestrator'
import type { Bitmap, LineRecognizer } from './paddle'
import type { OcrLine } from './paddleParse'

/** The crops of one captured frame; null where that crop is not calibrated. */
export interface ScanShot {
  contract: Uint8Array | null
  freight: Uint8Array | null
}

/**
 * the share of the freight crop's height the first, cheap look reads: the title and the panel labels. Checked on
 * the owner's five shots with three crops each (as shot, tight on the screen, cut at the top): all fifteen read
 * as the terminal, by the title or the panel labels.
 */
export const STRIP_SHARE = 0.18
/** the strip is read at most this wide: the title and the labels are large, and a smaller image reads faster */
export const STRIP_MAX_WIDTH = 800

export interface ScanDeps {
  readContract(png: Uint8Array): Promise<ReadResult>
  decode(png: Uint8Array): Bitmap
  /** OCR of the small strip (the freight check), with its short deadline */
  recognizeStrip: LineRecognizer
  /** OCR, the screen type and the freight read, in the OCR worker */
  scanFreight(img: Bitmap, templates: readonly BoxTemplate[]): Promise<FreightScan>
  /** hands the lines a worker scan read of a contract screen to the contract read's OCR, so it is not read twice */
  prime?(img: Bitmap, lines: OcrLine[]): void
  /** the OCR models are installed: without them there is no freight read */
  ocrAvailable(): boolean
  templates: { list(): BoxTemplate[]; remember(readId: string, features: (ThumbFeatures | null)[]): void }
  provider: () => ReaderProvider
  /** told when the freight read failed and the scan went on as a contract read */
  onFreightError?: (e: unknown) => void
  now?: () => number
  newId?: () => string
  clock?: () => Date
}

/** The top `share` of an image's rows, as a new bitmap. */
export function topStrip(img: Bitmap, share = STRIP_SHARE): Bitmap {
  const height = Math.max(1, Math.min(img.height, Math.ceil(img.height * share)))
  return { width: img.width, height, data: img.data.slice(0, img.width * height * 4) }
}

/**
 * decode and recognize that remember their last image, and `prime` that hands them lines read elsewhere: the
 * worker's scan of a contract screen and the contract read's OCR then read the crop once.
 */
export function rememberLastOcr(
  decode: (png: Uint8Array) => Bitmap,
  recognize: LineRecognizer
): { decode: (png: Uint8Array) => Bitmap; recognize: LineRecognizer; prime(img: Bitmap, lines: OcrLine[]): void } {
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
    },
    prime(img, lines) {
      lastLines = { img, lines: Promise.resolve(lines) }
    }
  }
}

/** The worker's scan of one crop: the freight read, or the contract screen's OCR lines. */
async function freightOf(img: Bitmap, deps: ScanDeps, started: number, now: () => number): Promise<{ read: ReadResult } | { lines: OcrLine[] }> {
  const scan = await deps.scanFreight(img, deps.templates.list())
  if (scan.kind !== 'freight') return { lines: scan.lines }
  const id = (deps.newId ?? randomUUID)()
  deps.templates.remember(id, scan.features)
  const read: ReadResult = {
    id,
    at: (deps.clock?.() ?? new Date()).toISOString(),
    engine: 'paddle',
    model: null,
    ms: Math.round(now() - started),
    fields: { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] },
    matchedContractId: null,
    freight: scan.read
  }
  return { read }
}

/**
 * Reads one SCAN. A freight crop's top strip read as the terminal makes it a freight read of that crop; without
 * a freight crop, the OCR reader's own pass over the contract crop can find the terminal (its lines then serve
 * the contract read). Anything else, or a freight read that fails, is the contract read of the contract crop.
 */
export async function scanScreen(shot: ScanShot, deps: ScanDeps): Promise<ReadResult> {
  const now = deps.now ?? (() => performance.now())
  const started = now()
  if (deps.ocrAvailable()) {
    try {
      if (shot.freight) {
        const img = deps.decode(shot.freight)
        const strip = topStrip(img)
        const k = Math.min(1, STRIP_MAX_WIDTH / strip.width)
        const look = k < 1 ? scaleRegion(strip, { x: 0, y: 0, w: strip.width, h: strip.height }, k) : strip
        if (classifyScreen(await deps.recognizeStrip(look)) === 'freight') {
          const out = await freightOf(img, deps, started, now)
          if ('read' in out) return out.read
        }
      } else if (shot.contract && deps.provider() === 'ocr') {
        const img = deps.decode(shot.contract)
        const out = await freightOf(img, deps, started, now)
        if ('read' in out) return out.read
        deps.prime?.(img, out.lines)
      }
    } catch (e) {
      deps.onFreightError?.(e)
      // a stalled worker was restarted: with no contract crop to read instead, the owner scans again
      if (e instanceof OcrTimeout && !shot.contract) return failedRead(READ_TIMED_OUT, deps)
    }
  }
  if (!shot.contract) return failedRead(CAPTURE_NO_CROP, deps)
  return deps.readContract(shot.contract)
}
