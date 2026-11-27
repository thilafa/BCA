// The ship hologram models: a ship's FleetYards holoLite GLB, fetched on demand and cached in userData/holo with its
// sha256. Never bundled: FleetYards is asked only when a client opens the hold of a calibrated ship.
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { HOLO_UNAVAILABLE, isHoloSlug } from '../../core/hold/holoCalibration'

export { HOLO_UNAVAILABLE }
export const FLEETYARDS_USER_AGENT = 'BCA (open-source Star Citizen hauling assistant; github.com/thilafa/BCA)'
const API = 'https://api.fleetyards.net/v1/models/'
/** larger than any holoLite seen (the Ironclad's is 13 MB) */
const MAX_BYTES = 64 * 1024 * 1024
/** after a failed fetch, FleetYards is not asked about that ship again for this long */
const RETRY_MS = 60_000
const API_TIMEOUT_MS = 30_000
const MODEL_TIMEOUT_MS = 180_000

export interface HoloModel {
  file: string
  sha256: string
  bytes: number
}
export type HoloModelResult = HoloModel | { error: string }

export interface HoloModels {
  /** the cached model, downloaded first when needed; never throws */
  get(slug: string): Promise<HoloModelResult>
}

export interface HoloModelsOptions {
  /** userData/holo */
  dir: string
  /** injected by tests; the global fetch otherwise */
  fetch?: typeof fetch
  now?: () => number
  maxBytes?: number
  retryMs?: number
}

const GLB_MAGIC = 0x46546c67 // 'glTF'
const JSON_CHUNK = 0x4e4f534a // 'JSON'

/** A binary glTF 2.0: the magic, version 2, a header length equal to the file's, and a JSON chunk first. */
export function isGlb(b: Uint8Array): boolean {
  if (b.length < 20) return false
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  return v.getUint32(0, true) === GLB_MAGIC && v.getUint32(4, true) === 2 && v.getUint32(8, true) === b.length && v.getUint32(16, true) === JSON_CHUNK
}

const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex')

interface Sidecar {
  slug: string
  sha256: string
  bytes: number
  source: string
  fetchedAt: string
}

export function createHoloModels(opts: HoloModelsOptions): HoloModels {
  const fetchFn = opts.fetch ?? fetch
  const now = opts.now ?? Date.now
  const maxBytes = opts.maxBytes ?? MAX_BYTES
  const retryMs = opts.retryMs ?? RETRY_MS
  /** models checked against their sha256 since start */
  const known = new Map<string, HoloModel>()
  const inflight = new Map<string, Promise<HoloModelResult>>()
  const failedAt = new Map<string, number>()
  /** one request to FleetYards at a time, across every ship */
  let queue: Promise<unknown> = Promise.resolve()

  const fileOf = (slug: string): string => join(opts.dir, `${slug}.glb`)
  const sidecarOf = (slug: string): string => join(opts.dir, `${slug}.json`)

  /** the cached file when it still matches the sha256 recorded with it */
  async function cached(slug: string): Promise<HoloModel | null> {
    try {
      const meta = JSON.parse(await fs.readFile(sidecarOf(slug), 'utf8')) as Partial<Sidecar>
      const data = await fs.readFile(fileOf(slug))
      if (typeof meta.sha256 !== 'string' || sha256(data) !== meta.sha256 || !isGlb(data)) return null
      return { file: fileOf(slug), sha256: meta.sha256, bytes: data.length }
    } catch {
      return null
    }
  }

  const headers = { 'User-Agent': FLEETYARDS_USER_AGENT }

  async function download(slug: string): Promise<HoloModel> {
    const api = await fetchFn(API + slug, { headers: { ...headers, Accept: 'application/json' }, signal: AbortSignal.timeout(API_TIMEOUT_MS) })
    if (!api.ok) throw new Error(`model API ${api.status}`)
    const info = (await api.json()) as { media?: { holoLite?: { url?: unknown } } } | null
    const url = info?.media?.holoLite?.url
    if (typeof url !== 'string' || new URL(url).protocol !== 'https:') throw new Error('no holoLite model')
    const res = await fetchFn(url, { headers, signal: AbortSignal.timeout(MODEL_TIMEOUT_MS) })
    if (!res.ok) throw new Error(`model ${res.status}`)
    if (Number(res.headers.get('content-length') ?? 0) > maxBytes) throw new Error('model too large')
    const data = new Uint8Array(await res.arrayBuffer())
    if (data.length > maxBytes || !isGlb(data)) throw new Error('not a glTF model')
    const model: HoloModel = { file: fileOf(slug), sha256: sha256(data), bytes: data.length }
    await fs.mkdir(opts.dir, { recursive: true })
    const tmp = model.file + '.tmp'
    await fs.writeFile(tmp, data)
    await fs.rename(tmp, model.file)
    const sidecar: Sidecar = { slug, sha256: model.sha256, bytes: model.bytes, source: url, fetchedAt: new Date(now()).toISOString() }
    await fs.writeFile(sidecarOf(slug), JSON.stringify(sidecar, null, 2))
    return model
  }

  async function resolve(slug: string): Promise<HoloModelResult> {
    const hit = known.get(slug) ?? (await cached(slug))
    if (hit) {
      known.set(slug, hit)
      return hit
    }
    const failed = failedAt.get(slug)
    if (failed !== undefined && now() - failed < retryMs) return { error: HOLO_UNAVAILABLE }
    const run = queue.then(() => download(slug))
    queue = run.catch(() => undefined)
    try {
      const model = await run
      known.set(slug, model)
      failedAt.delete(slug)
      return model
    } catch {
      failedAt.set(slug, now())
      await fs.rm(fileOf(slug) + '.tmp', { force: true }).catch(() => undefined)
      return { error: HOLO_UNAVAILABLE }
    }
  }

  return {
    get(slug) {
      if (!isHoloSlug(slug)) return Promise.resolve({ error: HOLO_UNAVAILABLE })
      let p = inflight.get(slug)
      if (!p) {
        p = resolve(slug).finally(() => inflight.delete(slug))
        inflight.set(slug, p)
      }
      return p
    }
  }
}
