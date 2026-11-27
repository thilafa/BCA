// The FREIGHT MANAGER terminal's OCR (Polish 2 §4.2): the first pass finds the panels, then each panel is read a
// second time, larger, because the terminal's tilted two-line titles and small count badges are missed at the
// capture's own scale.
import { panelRegions } from '../../core/reader/freight/parse'
import { DIM_LEVEL, greyLevels, scaleRegion, stretchContrast } from '../../core/reader/freight/thumb'
import type { Rect } from '../../core/reader/freight/types'
import type { Bitmap, LineRecognizer } from './paddle'
import type { OcrLine } from './paddleParse'

/** the second pass reads a panel at up to this scale… */
const MAX_SCALE = 2
/** …keeping its longer side within the detector's own limit (DET_MAX_SIDE, with a margin) */
const MAX_SIDE = 2400
/** a panel that cannot be enlarged by at least this much is not read again */
const MIN_SCALE = 1.25

const inside = (r: Rect, l: OcrLine): boolean => {
  const cx = l.box.x + l.box.w / 2
  const cy = l.box.y + l.box.h / 2
  return cx >= r.x && cx < r.x + r.w && cy >= r.y && cy < r.y + r.h
}

/**
 * The terminal's lines: the first pass's, with each panel's region replaced by its second, larger read
 * (mapped back to the image's pixels). A panel too large to enlarge keeps the first pass's lines.
 * `dim`: the panels read with stretched levels (an inactive panel): their boxes are measured less well.
 */
export async function freightLines(img: Bitmap, first: OcrLine[], recognize: LineRecognizer): Promise<{ lines: OcrLine[]; dim: Rect[] }> {
  let lines = first
  const dim: Rect[] = []
  for (const region of panelRegions(first, img)) {
    const scale = Math.min(MAX_SCALE, MAX_SIDE / Math.max(region.w, region.h))
    if (scale < MIN_SCALE) {
      // too large to enlarge: no second read, but a dim panel is still marked (its boxes are measured less well)
      if (greyLevels(img, region).hi < DIM_LEVEL) dim.push(region)
      continue
    }
    const larger = scaleRegion(img, region, scale)
    // a dim (inactive) panel's badges are faint: its levels are stretched (a bright panel's text reads better as it is)
    const levels = greyLevels(larger)
    if (levels.hi < DIM_LEVEL) dim.push(region)
    const again = await recognize(levels.hi < DIM_LEVEL ? stretchContrast(larger, levels) : larger)
    lines = [
      ...lines.filter((l) => !inside(region, l)),
      ...again.map((l) => ({
        text: l.text,
        confidence: l.confidence,
        box: { x: region.x + l.box.x / scale, y: region.y + l.box.y / scale, w: l.box.w / scale, h: l.box.h / scale }
      }))
    ]
  }
  return { lines, dim }
}
