// The owner's taught box sizes (Polish 2 §4.3): each a tile's features, kept in userData/freight-templates.json by
// size, at most MAX_PER_SIZE each (the oldest dropped). The features of recent reads are kept in memory so a tile
// can be taught from the review.
import { readFileSync } from 'node:fs'
import { templateOf, type BoxTemplate } from '../../core/reader/freight/boxSize'
import type { ThumbFeatures } from '../../core/reader/freight/thumb'
import { FREIGHT_BOX_SIZES } from '../../core/reader/freight/types'
import { writeFileAtomic } from '../persistence'

export const MAX_PER_SIZE = 12
/** reads whose tiles can still be taught */
export const RECENT_READS = 10

export const TEACH_UNKNOWN_READ = 'THAT READ CAN NO LONGER BE TAUGHT — SCAN AGAIN'
export const TEACH_NO_BOX = 'NO BOX WAS FOUND IN THAT TILE'
export const TEACH_BAD_SIZE = 'NOT A BOX SIZE'

export interface FreightTemplateStore {
  list(): BoxTemplate[]
  /** keeps a read's tile features (by FreightTileRead.index) for teaching */
  remember(readId: string, features: (ThumbFeatures | null)[]): void
  /** stores tile `tile` of read `readId` as a template of `size`; resolves to an error text, or null when stored */
  teach(readId: string, tile: number, size: number): Promise<string | null>
  /** how many templates each size has */
  counts(): Record<number, number>
  /** drops the templates of one size, or all (null) */
  forget(size: number | null): Promise<void>
}

const isTemplate = (t: unknown): t is BoxTemplate => {
  if (typeof t !== 'object' || t === null) return false
  const v = t as Record<string, unknown>
  return (
    (FREIGHT_BOX_SIZES as readonly unknown[]).includes(v['size']) &&
    ['width', 'height'].every((k) => typeof v[k] === 'number' && Number.isFinite(v[k])) &&
    Array.isArray(v['look']) &&
    (v['look'] as unknown[]).every((n) => typeof n === 'number' && Number.isFinite(n))
  )
}

function readTemplates(file: string): BoxTemplate[] {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { templates?: unknown }
    return Array.isArray(parsed.templates) ? parsed.templates.filter(isTemplate) : []
  } catch {
    // missing or unreadable: nothing taught yet
    return []
  }
}

export function createFreightTemplateStore(file: string): FreightTemplateStore {
  let templates = readTemplates(file)
  const recent = new Map<string, (ThumbFeatures | null)[]>()
  // writes go through writeFileAtomic's per-file chain, in call order, each with the list as it is then
  const write = (): Promise<void> => writeFileAtomic(file, JSON.stringify({ version: 1, templates }, null, 1))
  return {
    list: () => templates,
    remember(readId, features) {
      recent.set(readId, features)
      while (recent.size > RECENT_READS) recent.delete(recent.keys().next().value as string)
    },
    async teach(readId, tile, size) {
      if (!(FREIGHT_BOX_SIZES as readonly number[]).includes(size)) return TEACH_BAD_SIZE
      const features = recent.get(readId)
      if (!features) return TEACH_UNKNOWN_READ
      const f = Number.isInteger(tile) ? features[tile] : undefined
      if (!f) return TEACH_NO_BOX
      const same = templates.filter((t) => t.size === size)
      const kept = same.length >= MAX_PER_SIZE ? same.slice(same.length - MAX_PER_SIZE + 1) : same
      templates = [...templates.filter((t) => t.size !== size), ...kept, templateOf(size, f)]
      await write()
      return null
    },
    counts() {
      const out: Record<number, number> = {}
      for (const t of templates) out[t.size] = (out[t.size] ?? 0) + 1
      return out
    },
    async forget(size) {
      templates = size === null ? [] : templates.filter((t) => t.size !== size)
      await write()
    }
  }
}
