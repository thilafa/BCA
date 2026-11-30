// FleetYards' cargo grids for a ship's model (api.fleetyards.net/v1/models/<slug>/loadout-preview, its top-level
// `cargoGrids`), fetched on demand like the model itself and cached in userData/holo/<slug>.grids.json with when it
// was fetched and FleetYards' game data version (/v1/sc-data/sources, its default build). Never bundled, never
// committed: FleetYards is asked only when a client opens the hold of a ship whose model the shipped
// holo-calibration.json lists, and tablets get the grids from the PC.
//
// The cache is refreshed after GRIDS_REFRESH_DAYS, or once the model is fetched again after it; a failed refresh
// keeps the cached grids, and with nothing cached the ship's hologram falls back to the estimate (never fatal). An
// answer whose grids all fail to parse is a failure too (a changed or degraded answer must not replace good grids),
// and a cache written in another GRIDS_CACHE_FORMAT is ignored, so a parser fix takes effect at once.
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { parseFleetyardsGrids, type FleetyardsGrid } from '../../core/hold/fleetyardsGrids'
import { isHoloSlug } from '../../core/hold/holoCalibration'
import { createSerial, FLEETYARDS_USER_AGENT, readCapped, type Serial } from './models'

export const FLEETYARDS_GRIDS_UNAVAILABLE = 'FLEETYARDS GRIDS UNAVAILABLE'
/** the cached grids' format: raised whenever parseFleetyardsGrids changes what it keeps, so old caches are asked again */
export const GRIDS_CACHE_FORMAT = 1
/** FleetYards follows the game's patches; a cached ship's grids are asked for again after this many days */
export const GRIDS_REFRESH_DAYS = 14
const DAY_MS = 24 * 60 * 60 * 1000
const API = 'https://api.fleetyards.net/v1/'
/** a loadout preview is 75–250 KB (ports, items and doors besides the grids) */
const MAX_JSON_BYTES = 2 * 1024 * 1024
const MAX_SOURCES_BYTES = 64 * 1024
const TIMEOUT_MS = 30_000
/** after a failed fetch, FleetYards is not asked about that ship's grids again for this long */
const RETRY_MS = 60_000
/**
 * a model fetched within this long after the grids belongs to the same visit (the first use fetches both, one after
 * the other in the shared queue, a model taking up to 3 minutes): only a later model fetch asks for the grids again
 */
const MODEL_GRACE_MS = 15 * 60 * 1000
/** FleetYards' game data version is asked for at most once a day, whatever the number of ships */
const GAME_VERSION_MS = DAY_MS
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/

export interface HoloGridsData {
  slug: string
  /** ISO */
  fetchedAt: string
  /** FleetYards' game data version, e.g. 4.10.3-live.13165946; null when it did not say */
  gameVersion: string | null
  grids: FleetyardsGrid[]
}
export type HoloGridsResult = HoloGridsData | { error: string }

export interface HoloGrids {
  /** the cached grids, fetched first when missing or stale; never throws */
  get(slug: string): Promise<HoloGridsResult>
}

export interface HoloGridsOptions {
  /** userData/holo (the models' folder: a model's sidecar says when it was fetched) */
  dir: string
  /** injected by tests; the global fetch otherwise */
  fetch?: typeof fetch
  now?: () => number
  /** the queue shared with the model downloads */
  serial?: Serial
  refreshMs?: number
  retryMs?: number
  maxBytes?: number
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const timeOf = (iso: unknown): number | null => {
  if (typeof iso !== 'string') return null
  const t = Date.parse(iso)
  return Number.isFinite(t) ? t : null
}

async function readJson(res: Response, max: number): Promise<unknown> {
  return JSON.parse(new TextDecoder().decode(await readCapped(res, max))) as unknown
}

export function createHoloGrids(opts: HoloGridsOptions): HoloGrids {
  const fetchFn = opts.fetch ?? fetch
  const now = opts.now ?? Date.now
  const serial = opts.serial ?? createSerial()
  const refreshMs = opts.refreshMs ?? GRIDS_REFRESH_DAYS * DAY_MS
  const retryMs = opts.retryMs ?? RETRY_MS
  const maxBytes = opts.maxBytes ?? MAX_JSON_BYTES
  const inflight = new Map<string, Promise<HoloGridsResult>>()
  const failedAt = new Map<string, number>()
  const headers = { 'User-Agent': FLEETYARDS_USER_AGENT, Accept: 'application/json' }
  /** the last game version FleetYards gave, and when (a failure is not kept: it is asked again with the next grids) */
  let version: { value: string; at: number } | null = null

  const fileOf = (slug: string): string => join(opts.dir, `${slug}.grids.json`)

  async function cached(slug: string): Promise<HoloGridsData | null> {
    try {
      const raw = JSON.parse(await fs.readFile(fileOf(slug), 'utf8')) as unknown
      if (!isRecord(raw) || raw.format !== GRIDS_CACHE_FORMAT || raw.slug !== slug || timeOf(raw.fetchedAt) === null || !Array.isArray(raw.grids)) return null
      const gameVersion = typeof raw.gameVersion === 'string' && VERSION.test(raw.gameVersion) ? raw.gameVersion : null
      return { slug, fetchedAt: raw.fetchedAt as string, gameVersion, grids: parseFleetyardsGrids(raw.grids) }
    } catch {
      return null
    }
  }

  /** when the ship's model was last fetched (its sidecar, models.ts); null when it has not been */
  async function modelFetchedAt(slug: string): Promise<number | null> {
    try {
      const raw = JSON.parse(await fs.readFile(join(opts.dir, `${slug}.json`), 'utf8')) as unknown
      return isRecord(raw) ? timeOf(raw.fetchedAt) : null
    } catch {
      return null
    }
  }

  /** FleetYards' default game data build, e.g. 4.10.3-live.13165946; null on any failure (it is only shown) */
  async function gameVersion(): Promise<string | null> {
    if (version && now() - version.at < GAME_VERSION_MS) return version.value
    const value = await fetchGameVersion()
    if (value) version = { value, at: now() }
    return value
  }

  async function fetchGameVersion(): Promise<string | null> {
    try {
      const res = await fetchFn(API + 'sc-data/sources', { headers, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) })
      if (res.status !== 200) return null
      const body = await readJson(res, MAX_SOURCES_BYTES)
      const items = isRecord(body) && Array.isArray(body.items) ? body.items : []
      const version = (items.find((i) => isRecord(i) && i.default === true) as Record<string, unknown> | undefined)?.version
      return typeof version === 'string' && VERSION.test(version) ? version : null
    } catch {
      return null
    }
  }

  async function download(slug: string): Promise<HoloGridsData> {
    // a fixed https URL on FleetYards' API host; a redirect is not followed (manual), so it is a failure
    const res = await fetchFn(`${API}models/${slug}/loadout-preview`, { headers, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (res.status !== 200) throw new Error(`loadout preview ${res.status}`)
    const body = await readJson(res, maxBytes)
    if (!isRecord(body) || !Array.isArray(body.cargoGrids)) throw new Error('not a loadout preview')
    const grids = parseFleetyardsGrids(body)
    // grids listed and none readable: a changed or degraded answer, never "this ship has no grids"
    if (grids.length === 0 && body.cargoGrids.length > 0) throw new Error('no readable cargo grid')
    const data: HoloGridsData = { slug, fetchedAt: new Date(now()).toISOString(), gameVersion: await gameVersion(), grids }
    await fs.mkdir(opts.dir, { recursive: true })
    const file = fileOf(slug)
    await fs.writeFile(file + '.tmp', JSON.stringify({ ...data, format: GRIDS_CACHE_FORMAT }, null, 2))
    await fs.rename(file + '.tmp', file)
    return data
  }

  async function resolve(slug: string): Promise<HoloGridsResult> {
    const hit = await cached(slug)
    if (hit) {
      const at = timeOf(hit.fetchedAt)!
      const model = await modelFetchedAt(slug)
      const fresh = now() - at < refreshMs && (model === null || model <= at + MODEL_GRACE_MS)
      if (fresh) return hit
    }
    const failed = failedAt.get(slug)
    if (failed !== undefined && now() - failed < retryMs) return hit ?? { error: FLEETYARDS_GRIDS_UNAVAILABLE }
    try {
      const got = await serial(() => download(slug))
      failedAt.delete(slug)
      return got
    } catch {
      failedAt.set(slug, now())
      await fs.rm(fileOf(slug) + '.tmp', { force: true }).catch(() => undefined)
      // stale grids beat none
      return hit ?? { error: FLEETYARDS_GRIDS_UNAVAILABLE }
    }
  }

  return {
    get(slug) {
      if (!isHoloSlug(slug)) return Promise.resolve({ error: FLEETYARDS_GRIDS_UNAVAILABLE })
      let p = inflight.get(slug)
      if (!p) {
        p = resolve(slug).finally(() => inflight.delete(slug))
        inflight.set(slug, p)
      }
      return p
    }
  }
}
