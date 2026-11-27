// The freight scan the OCR worker runs (fix round 1, I9): OCR, the screen type, and for the FREIGHT MANAGER
// terminal the whole freight read (the larger panel pass, the stretch, the thumbnails), all off the main process.
import type { BoxTemplate } from '../../core/reader/freight/boxSize'
import { classifyScreen } from '../../core/reader/freight/parse'
import type { ThumbFeatures } from '../../core/reader/freight/thumb'
import type { FreightRead } from '../../core/reader/freight/types'
import { readFreightScreen } from './freightRead'
import type { Bitmap, LineRecognizer } from './paddle'
import type { OcrLine } from './paddleParse'

/** A scan's outcome: a contract screen's OCR lines (for the contract read), or the terminal's freight read. */
export type FreightScan = { kind: 'contract'; lines: OcrLine[] } | { kind: 'freight'; read: FreightRead; features: (ThumbFeatures | null)[] }

export async function scanForFreight(img: Bitmap, recognize: LineRecognizer, templates: readonly BoxTemplate[]): Promise<FreightScan> {
  const first = await recognize(img)
  if (classifyScreen(first) !== 'freight') return { kind: 'contract', lines: first }
  const { read, features } = await readFreightScreen(img, first, recognize, templates)
  return { kind: 'freight', read, features }
}
