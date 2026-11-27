// A tile's box size from its thumbnail (Polish 2 §4.3): the owner's taught templates when one is clearly nearest,
// else the geometry guess. Pure and deterministic.
import { LOOK_H, LOOK_W, type ThumbFeatures } from './thumb'
import { FREIGHT_BOX_SIZES, type SizeSource } from './types'

/**
 * Where each size's box sits in its tile, as fractions of the tile pitch (width, upright height), measured on
 * the owner's terminal shots. The game frames each box by its size, so the shapes follow BOX_DIMS: 32 and 24
 * are long bars told apart by their height, 16 and 2 are 2:1 bars (16 taller), 4 a small flat block, 8 and 1
 * square blocks (8 larger).
 */
export const SIZE_PROTOTYPES: Readonly<Record<number, { width: number; height: number }>> = {
  1: { width: 0.51, height: 0.485 },
  2: { width: 0.74, height: 0.31 },
  4: { width: 0.595, height: 0.24 },
  8: { width: 0.65, height: 0.585 },
  16: { width: 0.74, height: 0.365 },
  24: { width: 0.77, height: 0.225 },
  32: { width: 0.785, height: 0.165 }
}

/** how far a box's width and height may stray from its size's (fractions of the pitch), for one unit of distance */
const SPREAD_W = 0.035
const SPREAD_H = 0.025
/** the grey picture's weight against the geometry, in a template distance */
const LOOK_SPREAD = 0.6
/** a guess is confident only within this distance of its size… */
const MAX_DISTANCE = 3
/** …and this much nearer than the next size */
const MIN_MARGIN = 1

/** What a learned template keeps of a tile: the geometry and the grey picture (see thumbFeatures). */
export interface BoxTemplate {
  size: number
  width: number
  height: number
  look: number[]
}

/**
 * Sizes whose boxes have another size's shape (BOX_DIMS: 1 and 8 are cubes, 2 and 16 are 1:1:2 bars), told apart
 * on screen only by how large the game draws them: geometry alone never calls them confidently, a taught template
 * of the same size has to agree.
 */
export const PAIRED_SIZES: readonly number[] = [1, 8, 2, 16]

export interface BoxGuess {
  size: number
  confident: boolean
  source: SizeSource
  /** the winning distance and the next size's (for tests and the log) */
  distance: number
  margin: number
}

export const templateOf = (size: number, f: Pick<ThumbFeatures, 'width' | 'height' | 'look'>): BoxTemplate => ({
  size,
  width: f.width,
  height: f.height,
  look: [...f.look]
})

const geometryDistance = (a: { width: number; height: number }, b: { width: number; height: number }): number =>
  Math.hypot((a.width - b.width) / SPREAD_W, (a.height - b.height) / SPREAD_H)

const lookDistance = (a: readonly number[], b: readonly number[]): number => {
  const n = Math.min(a.length, b.length)
  if (n === 0) return 0
  let sum = 0
  for (let i = 0; i < n; i++) sum += (a[i]! - b[i]!) ** 2
  return Math.sqrt(sum / n) / LOOK_SPREAD
}

/** a template whose picture has the size this build makes (a stored one from another layout is skipped) */
const usable = (t: BoxTemplate): boolean => t.look.length === LOOK_W * LOOK_H && (FREIGHT_BOX_SIZES as readonly number[]).includes(t.size)

/** The best size by `distance`, with its margin over the best other size. */
function nearest<T>(items: readonly T[], sizeOf: (t: T) => number, distance: (t: T) => number): { size: number; distance: number; margin: number } | null {
  const best = new Map<number, number>()
  for (const t of items) {
    const d = distance(t)
    const size = sizeOf(t)
    if (d < (best.get(size) ?? Infinity)) best.set(size, d)
  }
  // ties go to the smaller size, so the result never depends on input order
  const ranked = [...best.entries()].sort((a, b) => a[1] - b[1] || a[0] - b[0])
  if (ranked.length === 0) return null
  const [size, d] = ranked[0]!
  return { size, distance: d, margin: (ranked[1]?.[1] ?? Infinity) - d }
}

const confidentOf = (r: { distance: number; margin: number }): boolean => r.distance <= MAX_DISTANCE && r.margin >= MIN_MARGIN

/**
 * The box size of a thumbnail. The geometry guess is the nearest prototype. The nearest taught template (within
 * reach) of another size makes the read amber, with the template's size as the guess; one of the same size that is
 * clearly nearer than any other size's template makes it confident. Without an agreeing template the geometry is
 * confident only when close and clearly nearer than the next size, and never for a paired size (PAIRED_SIZES).
 * Sizes not in `allowed` are never guessed.
 */
export function classifyBox(f: ThumbFeatures, templates: readonly BoxTemplate[], allowed: readonly number[] = FREIGHT_BOX_SIZES): BoxGuess | null {
  const sizes = FREIGHT_BOX_SIZES.filter((s) => allowed.includes(s))
  const byShape = nearest(sizes, (s) => s, (s) => geometryDistance(f, SIZE_PROTOTYPES[s]!))
  if (!byShape) return null
  const taught = templates.filter((t) => usable(t) && sizes.includes(t.size as (typeof sizes)[number]))
  const byTemplate = nearest(taught, (t) => t.size, (t) => Math.hypot(geometryDistance(f, t), lookDistance(f.look, t.look)))
  if (byTemplate && byTemplate.distance <= MAX_DISTANCE) {
    if (byTemplate.size !== byShape.size) return { ...byTemplate, confident: false, source: 'template' }
    if (confidentOf(byTemplate)) return { ...byTemplate, confident: true, source: 'template' }
  }
  return { ...byShape, confident: confidentOf(byShape) && !PAIRED_SIZES.includes(byShape.size), source: 'geometry' }
}
