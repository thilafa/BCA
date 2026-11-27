// Teaching box sizes: a tile of a recent read is stored as a template by size, kept across restarts (Polish 2 §4.3).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { classifyBox } from '@core/reader/freight/boxSize'
import { thumbnailRegion } from '@core/reader/freight/parse'
import { thumbFeatures, type ThumbFeatures } from '@core/reader/freight/thumb'
import {
  createFreightTemplateStore,
  MAX_PER_SIZE,
  RECENT_READS,
  TEACH_BAD_SIZE,
  TEACH_NO_BOX,
  TEACH_UNKNOWN_READ
} from '../../../src/main/reader/freightTemplates'
import { drawTiles } from '../../core/reader/freight/synthetic'

let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-freight-'))
  file = join(dir, 'freight-templates.json')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** a box halfway between 2 and 16 SCU (geometry cannot tell), textured */
function tile(texture: 'bands' | 'checks'): ThumbFeatures {
  const { img, badges } = drawTiles([{ size: 2, width: 0.74, height: 0.338, texture }])
  return thumbFeatures(img, thumbnailRegion(badges[0]!, 160, img), 160)!
}

describe('createFreightTemplateStore', () => {
  it('teaches a tile of a recent read and keeps it in the file', async () => {
    const store = createFreightTemplateStore(file)
    expect(store.list()).toEqual([])
    store.remember('r1', [tile('bands'), null, tile('checks')])
    expect(await store.teach('r1', 0, 2)).toBeNull()
    expect(await store.teach('r1', 2, 16)).toBeNull()
    expect(store.list().map((t) => t.size)).toEqual([2, 16])
    const again = createFreightTemplateStore(file)
    expect(again.list()).toEqual(store.list())
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ version: 1 })
  })

  it('the taught templates then make the geometry call sure, or name the other size (amber)', async () => {
    const store = createFreightTemplateStore(file)
    expect(classifyBox(tile('checks'), store.list())?.confident).toBe(false)
    store.remember('r1', [tile('bands'), tile('checks')])
    await store.teach('r1', 0, 2)
    await store.teach('r1', 1, 16)
    const geo = classifyBox(tile('checks'), [])!.size
    const [agree, other, otherSize] = geo === 16 ? (['checks', 'bands', 2] as const) : (['bands', 'checks', 16] as const)
    expect(classifyBox(tile(agree), store.list())).toMatchObject({ size: geo, confident: true, source: 'template' })
    expect(classifyBox(tile(other), store.list())).toMatchObject({ size: otherSize, confident: false, source: 'template' })
  })

  it('refuses an unknown read, a tile without a box and a size that is not one', async () => {
    const store = createFreightTemplateStore(file)
    store.remember('r1', [null])
    expect(await store.teach('nope', 0, 32)).toBe(TEACH_UNKNOWN_READ)
    expect(await store.teach('r1', 0, 32)).toBe(TEACH_NO_BOX)
    expect(await store.teach('r1', 5, 32)).toBe(TEACH_NO_BOX)
    expect(await store.teach('r1', 0, 3)).toBe(TEACH_BAD_SIZE)
  })

  it('keeps the newest MAX_PER_SIZE templates per size and the last RECENT_READS reads', async () => {
    const store = createFreightTemplateStore(file)
    store.remember('r', [tile('bands')])
    for (let i = 0; i < MAX_PER_SIZE + 3; i++) await store.teach('r', 0, 4)
    expect(store.list().filter((t) => t.size === 4)).toHaveLength(MAX_PER_SIZE)
    for (let i = 0; i < RECENT_READS; i++) store.remember(`n${i}`, [tile('bands')])
    expect(await store.teach('r', 0, 4)).toBe(TEACH_UNKNOWN_READ)
  })

  it('counts the taught sizes and forgets one size or all, in the file too', async () => {
    const store = createFreightTemplateStore(file)
    store.remember('r', [tile('bands'), tile('checks')])
    await store.teach('r', 0, 2)
    await store.teach('r', 1, 16)
    await store.teach('r', 1, 16)
    expect(store.counts()).toEqual({ 2: 1, 16: 2 })
    await store.forget(16)
    expect(store.counts()).toEqual({ 2: 1 })
    expect(createFreightTemplateStore(file).counts()).toEqual({ 2: 1 })
    await store.forget(null)
    expect(store.list()).toEqual([])
    expect(createFreightTemplateStore(file).list()).toEqual([])
  })

  it('starts empty from a missing or broken file, and drops malformed entries', () => {
    expect(createFreightTemplateStore(join(dir, 'none.json')).list()).toEqual([])
    const broken = join(dir, 'broken.json')
    writeFileSync(broken, JSON.stringify({ templates: [{ size: 3 }, { size: 8, width: 1, height: 1, look: [0] }] }))
    expect(createFreightTemplateStore(broken).list()).toEqual([{ size: 8, width: 1, height: 1, look: [0] }])
  })
})
