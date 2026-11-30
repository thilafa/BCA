// HTTP routes under /holo/, behind the server's usual pairing check (src/main/server.ts):
//   GET    /holo/calibration.json   the calibration in force, which ships the user's override changes, and every
//                                   ship's model slug (a ship with a model and no entry gets an estimate on the client)
//   GET    /holo/<slug>.glb         a listed ship's model, fetched from FleetYards on first use
//   PUT    /holo/calibration/<ship> SAVE (this PC only): body { entry }
//   DELETE /holo/calibration/<ship> RESET (this PC only)
import { createReadStream } from 'node:fs'
import type * as http from 'node:http'
import { isHoloSlug, parseHoloEntry } from '../../core/hold/holoCalibration'
import type { HoloCalibrationStore } from './calibrationStore'
import { HOLO_UNAVAILABLE, type HoloModels } from './models'

export const CALIBRATION_LOCAL_ONLY = 'HOLOGRAM CALIBRATION CAN ONLY BE CHANGED ON THIS PC'
/** a calibration entry is a few hundred bytes */
const MAX_BODY = 64 * 1024
const MODEL_PATH = /^\/holo\/([^/]+)\.glb$/
const ENTRY_PATH = /^\/holo\/calibration\/([^/]+)$/

/** `local`: the request comes from this PC (loopback) */
export type HoloRoutes = (req: http.IncomingMessage, res: http.ServerResponse, url: URL, local: boolean) => void

const text = (res: http.ServerResponse, status: number, body: string): void => {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' }).end(body)
}

function readJson(req: http.IncomingMessage, res: http.ServerResponse, then: (body: unknown) => void): void {
  const chunks: Buffer[] = []
  let size = 0
  let done = false
  req.on('data', (chunk: Buffer) => {
    if (done) return
    size += chunk.length
    if (size <= MAX_BODY) return void chunks.push(chunk)
    done = true
    res.writeHead(413, { 'Content-Type': 'text/plain', Connection: 'close' }).end('Payload Too Large')
  })
  req.on('end', () => {
    if (done) return
    let body: unknown
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      return text(res, 400, 'body must be JSON')
    }
    then(body)
  })
  req.on('error', () => res.destroy())
}

export function createHoloRoutes(deps: { calibration: HoloCalibrationStore; models: HoloModels }): HoloRoutes {
  const { calibration, models } = deps

  function serveModel(req: http.IncomingMessage, res: http.ServerResponse, slug: string): void {
    // only a slug the shipped file lists: no client can make this PC download anything else
    const listed = Object.values(calibration.models()).includes(slug)
    if (!isHoloSlug(slug) || !listed) return text(res, 404, 'Not Found')
    void models
      .get(slug)
      .then((got) => {
        if ('error' in got) return text(res, 503, HOLO_UNAVAILABLE)
        const etag = `"${got.sha256}"`
        const headers = { ETag: etag, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' }
        if (req.headers['if-none-match'] === etag) return void res.writeHead(304, headers).end()
        res.writeHead(200, { ...headers, 'Content-Type': 'model/gltf-binary', 'Content-Length': got.bytes })
        if (req.method === 'HEAD') return void res.end()
        createReadStream(got.file)
          .on('error', () => res.destroy())
          .pipe(res)
      })
      .catch(() => (res.headersSent ? res.destroy() : text(res, 503, HOLO_UNAVAILABLE)))
  }

  function changeEntry(req: http.IncomingMessage, res: http.ServerResponse, ship: string): void {
    if (!Object.hasOwn(calibration.models(), ship)) return text(res, 404, 'NO HOLOGRAM FOR THIS SHIP')
    const done = (p: Promise<void>): void =>
      void p.then(
        () => res.writeHead(204).end(),
        (e: unknown) => text(res, 500, e instanceof Error ? e.message : String(e))
      )
    if (req.method === 'DELETE') return done(calibration.reset(ship))
    readJson(req, res, (body) => {
      const entry = parseHoloEntry((body as { entry?: unknown } | null)?.entry)
      if (!entry || entry.slug !== calibration.models()[ship]) return text(res, 400, 'not a valid calibration entry for this ship')
      done(calibration.save(ship, entry))
    })
  }

  return (req, res, url, local) => {
    const method = req.method ?? 'GET'
    const read = method === 'GET' || method === 'HEAD'
    if (url.pathname === '/holo/calibration.json') {
      if (!read) return void res.writeHead(405, { Allow: 'GET, HEAD' }).end()
      const body = JSON.stringify({ ships: calibration.get(), overridden: calibration.overridden(), models: calibration.models() })
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' })
      return void res.end(method === 'HEAD' ? undefined : body)
    }
    const model = MODEL_PATH.exec(url.pathname)
    if (model) {
      if (!read) return void res.writeHead(405, { Allow: 'GET, HEAD' }).end()
      return serveModel(req, res, model[1]!)
    }
    const entry = ENTRY_PATH.exec(url.pathname)
    if (entry) {
      if (method !== 'PUT' && method !== 'DELETE') return void res.writeHead(405, { Allow: 'PUT, DELETE' }).end()
      if (!local) return text(res, 403, CALIBRATION_LOCAL_ONLY)
      let ship: string
      try {
        ship = decodeURIComponent(entry[1]!)
      } catch {
        return text(res, 400, 'Bad Request')
      }
      return changeEntry(req, res, ship)
    }
    text(res, 404, 'Not Found')
  }
}
