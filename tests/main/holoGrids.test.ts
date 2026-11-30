import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHoloGrids, FLEETYARDS_GRIDS_UNAVAILABLE, GRIDS_CACHE_FORMAT, GRIDS_REFRESH_DAYS } from '../../src/main/holo/grids'
import { createSerial, FLEETYARDS_USER_AGENT } from '../../src/main/holo/models'

// a synthetic loadout preview, shaped like FleetYards' answer (other parts of it are ignored)
const PREVIEW = {
  holoHull: null,
  ports: [{ name: 'p' }],
  items: [],
  moduleHulls: [{ cargoGrids: [{ name: 'in a module', position: [0, 0, 0], rotation: [0, 0, 0, 1], size: [1, 1, 1] }] }],
  servicingAreas: [],
  cargoGrids: [
    { name: 'hardpoint_cargogrid_left', port: 'hardpoint_cargogrid_left', parentPort: null, position: [-2, -1, 0], rotation: [0, 0, 0, 1], size: [2.5, 2.5, 5], capacity: 16, stripped: false },
    { name: 'broken', position: [0, 0, 0] }
  ],
  doors: []
}
const SOURCES = { items: [{ environment: 'live', version: '4.10.3-live.1', default: true }, { environment: 'ptu', version: '5.0.0-ptu.2', default: false }] }
const GRID = { name: 'hardpoint_cargogrid_left', port: 'hardpoint_cargogrid_left', position: [-2, -1, 0], rotation: [0, 0, 0, 1], size: [2.5, 2.5, 5], capacity: 16 }
const DAY = 24 * 60 * 60 * 1000
const T0 = Date.parse('2026-11-30T12:00:00Z')

interface Call {
  url: string
  agent: string | null
  redirect: RequestRedirect | undefined
}

function fakeFleetYards(opts: { preview?: () => Response; sources?: () => Response } = {}) {
  const calls: Call[] = []
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input)
    calls.push({ url, agent: new Headers(init?.headers).get('User-Agent'), redirect: init?.redirect })
    if (url === 'https://api.fleetyards.net/v1/models/drak-ironclad/loadout-preview') return opts.preview?.() ?? Response.json(PREVIEW)
    if (url === 'https://api.fleetyards.net/v1/sc-data/sources') return opts.sources?.() ?? Response.json(SOURCES)
    return new Response('nope', { status: 404 })
  }
  return { fetch: fetch as typeof globalThis.fetch, calls }
}

let dir: string
let now: number
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-holo-grids-'))
  now = T0
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const file = (): string => join(dir, 'drak-ironclad.grids.json')

describe('createHoloGrids', () => {
  it("fetches the ship's loadout preview and FleetYards' game version with BCA's User-Agent, and caches the grids alone", async () => {
    const fy = fakeFleetYards()
    const grids = createHoloGrids({ dir, fetch: fy.fetch, now: () => now })
    const got = await grids.get('drak-ironclad')
    expect(got).toEqual({ slug: 'drak-ironclad', fetchedAt: '2026-11-30T12:00:00.000Z', gameVersion: '4.10.3-live.1', grids: [GRID] })
    expect(fy.calls.map((c) => c.url)).toEqual(['https://api.fleetyards.net/v1/models/drak-ironclad/loadout-preview', 'https://api.fleetyards.net/v1/sc-data/sources'])
    expect(fy.calls.every((c) => c.agent === FLEETYARDS_USER_AGENT && c.redirect === 'manual')).toBe(true)
    // the cache holds the parsed grids only, never the rest of FleetYards' answer, with the parser's cache format
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toEqual({ ...got, format: GRIDS_CACHE_FORMAT })
    expect(existsSync(file() + '.tmp')).toBe(false)
    // a second ask is answered from the cache
    expect(await createHoloGrids({ dir, fetch: fy.fetch, now: () => now }).get('drak-ironclad')).toEqual(got)
    expect(fy.calls).toHaveLength(2)
  })

  it(`asks again after ${GRIDS_REFRESH_DAYS} days`, async () => {
    const fy = fakeFleetYards()
    const grids = createHoloGrids({ dir, fetch: fy.fetch, now: () => now })
    await grids.get('drak-ironclad')
    now = T0 + (GRIDS_REFRESH_DAYS - 1) * DAY
    await grids.get('drak-ironclad')
    expect(fy.calls).toHaveLength(2)
    now = T0 + GRIDS_REFRESH_DAYS * DAY
    const got = await grids.get('drak-ironclad')
    expect(fy.calls).toHaveLength(4)
    expect(got).toMatchObject({ fetchedAt: new Date(now).toISOString() })
  })

  it('asks again once the model has been fetched well after the grids, not when they were fetched together', async () => {
    const fy = fakeFleetYards()
    const grids = createHoloGrids({ dir, fetch: fy.fetch, now: () => now })
    await grids.get('drak-ironclad')
    const previews = (): number => fy.calls.filter((c) => c.url.endsWith('loadout-preview')).length
    // the model's sidecar (models.ts) records an older fetch: the grids stand
    writeFileSync(join(dir, 'drak-ironclad.json'), JSON.stringify({ slug: 'drak-ironclad', fetchedAt: new Date(T0 - DAY).toISOString() }))
    now = T0 + DAY
    await grids.get('drak-ironclad')
    expect(previews()).toBe(1)
    // first use: the model downloaded just after the grids (one queue) is the same visit, not a new model
    writeFileSync(join(dir, 'drak-ironclad.json'), JSON.stringify({ slug: 'drak-ironclad', fetchedAt: new Date(T0 + 3 * 60 * 1000).toISOString() }))
    await grids.get('drak-ironclad')
    expect(previews()).toBe(1)
    // a model fetched again later may be a new hull: the grids follow
    writeFileSync(join(dir, 'drak-ironclad.json'), JSON.stringify({ slug: 'drak-ironclad', fetchedAt: new Date(T0 + DAY - 1000).toISOString() }))
    await grids.get('drak-ironclad')
    expect(previews()).toBe(2)
  })

  it("asks for FleetYards' game version once a day, not with every grids download", async () => {
    const fy = fakeFleetYards()
    const grids = createHoloGrids({ dir, fetch: fy.fetch, now: () => now })
    await grids.get('drak-ironclad')
    rmSync(file())
    now = T0 + 60_000
    expect(await grids.get('drak-ironclad')).toMatchObject({ gameVersion: '4.10.3-live.1' })
    const sources = (): number => fy.calls.filter((c) => c.url.endsWith('sc-data/sources')).length
    expect(sources()).toBe(1)
    rmSync(file())
    now = T0 + DAY + 1
    await grids.get('drak-ironclad')
    expect(sources()).toBe(2)
  })

  it('keeps stale grids when a refresh fails, and waits before asking again', async () => {
    let up = true
    const fy = fakeFleetYards({ preview: () => (up ? Response.json(PREVIEW) : new Response('down', { status: 502 })) })
    const grids = createHoloGrids({ dir, fetch: fy.fetch, now: () => now, retryMs: 60_000 })
    const first = await grids.get('drak-ironclad')
    up = false
    now = T0 + GRIDS_REFRESH_DAYS * DAY
    expect(await grids.get('drak-ironclad')).toEqual(first)
    expect(await grids.get('drak-ironclad')).toEqual(first)
    expect(fy.calls.filter((c) => c.url.endsWith('loadout-preview'))).toHaveLength(2)
  })

  it('keeps good cached grids when a refresh answers grids that all fail to parse (a degraded answer)', async () => {
    let degraded = false
    const fy = fakeFleetYards({ preview: () => Response.json(degraded ? { cargoGrids: [{ name: 'changed shape', pos: [0, 0, 0] }] } : PREVIEW) })
    const grids = createHoloGrids({ dir, fetch: fy.fetch, now: () => now, retryMs: 60_000 })
    const first = await grids.get('drak-ironclad')
    const before = readFileSync(file(), 'utf8')
    degraded = true
    now = T0 + GRIDS_REFRESH_DAYS * DAY
    expect(await grids.get('drak-ironclad')).toEqual(first)
    expect(readFileSync(file(), 'utf8')).toBe(before)
    // with nothing cached it is unavailable, never an empty list cached for 14 days
    rmSync(file())
    expect(await createHoloGrids({ dir, fetch: fy.fetch, now: () => now }).get('drak-ironclad')).toEqual({ error: FLEETYARDS_GRIDS_UNAVAILABLE })
    expect(existsSync(file())).toBe(false)
  })

  it('caches an answer that truly lists no grids', async () => {
    const fy = fakeFleetYards({ preview: () => Response.json({ cargoGrids: [] }) })
    expect(await createHoloGrids({ dir, fetch: fy.fetch, now: () => now }).get('drak-ironclad')).toMatchObject({ grids: [] })
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toMatchObject({ grids: [], format: GRIDS_CACHE_FORMAT })
  })

  it('asks again when the cache was written in another format (a parser fix invalidates old caches)', async () => {
    const fy = fakeFleetYards()
    const stale = { slug: 'drak-ironclad', fetchedAt: new Date(T0).toISOString(), gameVersion: null, grids: [GRID] }
    for (const format of [undefined, GRIDS_CACHE_FORMAT - 1, 'x']) {
      writeFileSync(file(), JSON.stringify(format === undefined ? stale : { ...stale, format }))
      await createHoloGrids({ dir, fetch: fy.fetch, now: () => now }).get('drak-ironclad')
    }
    expect(fy.calls.filter((c) => c.url.endsWith('loadout-preview'))).toHaveLength(3)
    expect(JSON.parse(readFileSync(file(), 'utf8')).format).toBe(GRIDS_CACHE_FORMAT)
  })

  it('is unavailable, never throwing, when nothing can be fetched or cached', async () => {
    const answers: Array<() => Response> = [
      () => new Response('down', { status: 503 }),
      // a redirect is not followed
      () => new Response(null, { status: 302, headers: { Location: 'https://elsewhere.example/x.json' } }),
      () => new Response('<html>', { status: 200 }),
      () => Response.json({ ports: [] }),
      () => new Response(JSON.stringify({ cargoGrids: [], pad: 'x'.repeat(5000) }), { status: 200 })
    ]
    for (const preview of answers) {
      const fy = fakeFleetYards({ preview })
      const grids = createHoloGrids({ dir, fetch: fy.fetch, now: () => now, maxBytes: 4096 })
      expect(await grids.get('drak-ironclad')).toEqual({ error: FLEETYARDS_GRIDS_UNAVAILABLE })
      expect(fy.calls.every((c) => !c.url.includes('elsewhere'))).toBe(true)
    }
    expect(existsSync(file())).toBe(false)
  })

  it('keeps the grids when only the game version cannot be had', async () => {
    const fy = fakeFleetYards({ sources: () => new Response('down', { status: 500 }) })
    expect(await createHoloGrids({ dir, fetch: fy.fetch, now: () => now }).get('drak-ironclad')).toMatchObject({ gameVersion: null, grids: [GRID] })
    rmSync(file())
    const odd = fakeFleetYards({ sources: () => Response.json({ items: [{ version: '<script>', default: true }] }) })
    expect(await createHoloGrids({ dir, fetch: odd.fetch, now: () => now }).get('drak-ironclad')).toMatchObject({ gameVersion: null })
  })

  it('never asks FleetYards about a slug that is not one', async () => {
    const fy = fakeFleetYards()
    expect(await createHoloGrids({ dir, fetch: fy.fetch }).get('../x')).toEqual({ error: FLEETYARDS_GRIDS_UNAVAILABLE })
    expect(fy.calls).toEqual([])
  })

  it('shares one queue with the model downloads: never two requests to FleetYards at once', async () => {
    const serial = createSerial()
    let active = 0
    let most = 0
    const slow = async (): Promise<Response> => {
      active++
      most = Math.max(most, active)
      await new Promise((r) => setTimeout(r, 5))
      active--
      return Response.json(PREVIEW)
    }
    const fy = fakeFleetYards({ preview: () => new Response(null, { status: 599 }) })
    const fetch = (async (input: string | URL | Request, init?: RequestInit) => (String(input).endsWith('loadout-preview') ? slow() : fy.fetch(input, init))) as typeof globalThis.fetch
    const grids = createHoloGrids({ dir, fetch, now: () => now, serial })
    const other = serial(async () => {
      active++
      most = Math.max(most, active)
      await new Promise((r) => setTimeout(r, 5))
      active--
    })
    await Promise.all([other, grids.get('drak-ironclad')])
    expect(most).toBe(1)
  })
})
