// The ship hologram models: a ship's FleetYards holoLite GLB, fetched on demand and cached in userData/holo with its
// sha256. Never bundled: FleetYards is asked only when a client opens the hold of a ship whose model the shipped
// holo-calibration.json lists (a calibration, or its `models` map).
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { HOLO_UNAVAILABLE, isHoloSlug } from '../../core/hold/holoCalibration'

export { HOLO_UNAVAILABLE }
export const FLEETYARDS_USER_AGENT = 'BCA (open-source Star Citizen hauling assistant; github.com/thilafa/BCA)'
const API = 'https://api.fleetyards.net/v1/models/'
/** the only hosts a model file is fetched from: the API's own blob links redirect to FleetYards' storage */
const MODEL_HOSTS = ['api.fleetyards.net', 'storage.fltyrd.net']
const MAX_REDIRECTS = 3
const REDIRECT = new Set([301, 302, 303, 307, 308])
/** larger than any holoLite seen (the Ironclad's is 13 MB) */
const MAX_BYTES = 64 * 1024 * 1024
/** the model API's JSON answer (a few KB): read no further than this */
const MAX_API_BYTES = 2 * 1024 * 1024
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

/** runs tasks one at a time, in order; a failed task does not stop the next */
export type Serial = <T>(task: () => Promise<T>) => Promise<T>

/** One queue for every request to FleetYards (models and cargo grids share it): never two at once. */
export function createSerial(): Serial {
  let queue: Promise<unknown> = Promise.resolve()
  return (task) => {
    const run = queue.then(task)
    queue = run.catch(() => undefined)
    return run
  }
}

export interface HoloModelsOptions {
  /** userData/holo */
  dir: string
  /** injected by tests; the global fetch otherwise */
  fetch?: typeof fetch
  now?: () => number
  maxBytes?: number
  retryMs?: number
  /** the queue shared with the other FleetYards requests; a queue of its own otherwise */
  serial?: Serial
}

const GLB_MAGIC = 0x46546c67 // 'glTF'
const JSON_CHUNK = 0x4e4f534a // 'JSON'

/** A binary glTF 2.0: the magic, version 2, a header length equal to the file's, and a JSON chunk first. */
export function isGlb(b: Uint8Array): boolean {
  if (b.length < 20) return false
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  return v.getUint32(0, true) === GLB_MAGIC && v.getUint32(4, true) === 2 && v.getUint32(8, true) === b.length && v.getUint32(16, true) === JSON_CHUNK
}

/**
 * The GLB names no outside file: every buffer and image is in the binary chunk or a data: URI. GLTFLoader on every
 * tablet would otherwise fetch what it names.
 */
export function isSelfContainedGlb(b: Uint8Array): boolean {
  if (!isGlb(b)) return false
  const length = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(12, true)
  if (20 + length > b.length) return false
  let json: { buffers?: unknown; images?: unknown }
  try {
    json = JSON.parse(new TextDecoder().decode(b.subarray(20, 20 + length))) as typeof json
  } catch {
    return false
  }
  const entries = [json.buffers, json.images].flatMap((list) => (Array.isArray(list) ? (list as unknown[]) : []))
  return entries.every((e) => {
    const uri = (e as { uri?: unknown } | null)?.uri
    return uri === undefined || (typeof uri === 'string' && uri.startsWith('data:'))
  })
}

/** an https URL on one of `hosts` (exact host, default port, no credentials) */
export function allowedUrl(url: string, hosts: readonly string[]): URL | null {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && hosts.includes(u.host) && u.username === '' && u.password === '' ? u : null
  } catch {
    return null
  }
}

/** The body, read until it passes `max` bytes at most (a missing or wrong Content-Length never lets more in). */
export async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  if (Number(res.headers.get('content-length') ?? 0) > max) throw new Error('response too large')
  const reader = res.body?.getReader()
  if (!reader) return new Uint8Array(0)
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > max) {
      await reader.cancel().catch(() => undefined)
      throw new Error('response too large')
    }
    chunks.push(value)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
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
  const serial = opts.serial ?? createSerial()

  const fileOf = (slug: string): string => join(opts.dir, `${slug}.glb`)
  const sidecarOf = (slug: string): string => join(opts.dir, `${slug}.json`)

  /** the cached file when it still matches the sha256 recorded with it */
  async function cached(slug: string): Promise<HoloModel | null> {
    try {
      const meta = JSON.parse(await fs.readFile(sidecarOf(slug), 'utf8')) as Partial<Sidecar>
      const data = await fs.readFile(fileOf(slug))
      if (typeof meta.sha256 !== 'string' || sha256(data) !== meta.sha256 || !isSelfContainedGlb(data)) return null
      return { file: fileOf(slug), sha256: meta.sha256, bytes: data.length }
    } catch {
      return null
    }
  }

  const headers = { 'User-Agent': FLEETYARDS_USER_AGENT }

  /**
   * GETs a model file, following at most MAX_REDIRECTS redirects itself: every hop must be https on MODEL_HOSTS, so
   * neither FleetYards' answer nor a redirect can point this PC anywhere else.
   */
  async function fetchModel(first: string, signal: AbortSignal): Promise<{ res: Response; url: string }> {
    let url = first
    for (let hop = 0; ; hop++) {
      const at = allowedUrl(url, MODEL_HOSTS)
      if (!at) throw new Error('model url not on the allowlist')
      const res = await fetchFn(at.href, { headers, redirect: 'manual', signal })
      if (!REDIRECT.has(res.status)) return { res, url: at.href }
      const location = res.headers.get('location')
      if (hop >= MAX_REDIRECTS || !location) throw new Error('too many redirects')
      url = new URL(location, at).href
    }
  }

  async function download(slug: string): Promise<HoloModel> {
    const api = await fetchFn(API + slug, { headers: { ...headers, Accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(API_TIMEOUT_MS) })
    if (!api.ok) throw new Error(`model API ${api.status}`)
    const info = JSON.parse(new TextDecoder().decode(await readCapped(api, MAX_API_BYTES))) as { media?: { holoLite?: { url?: unknown } } } | null
    const link = info?.media?.holoLite?.url
    if (typeof link !== 'string') throw new Error('no holoLite model')
    const { res, url } = await fetchModel(link, AbortSignal.timeout(MODEL_TIMEOUT_MS))
    if (!res.ok) throw new Error(`model ${res.status}`)
    const data = await readCapped(res, maxBytes)
    if (!isSelfContainedGlb(data)) throw new Error('not a self-contained glTF model')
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
    try {
      const model = await serial(() => download(slug))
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
