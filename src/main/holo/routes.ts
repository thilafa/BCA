// HTTP routes under /holo/, behind the server's usual pairing check (src/main/server.ts):
//   GET    /holo/calibration.json   the calibration in force, which ships the user's override changes, and every
//                                   ship's model slug (a ship with a model and no entry gets an estimate on the client)
//   GET    /holo/<slug>.glb         a listed ship's model, fetched from FleetYards on first use
//   GET    /holo/grids/<ship>.json  FleetYards' cargo grids for a ship with a model, matched to its grids: the
//                                   placements they give, the bow they imply, and what did not match (or why none
//                                   can be used); fetched from FleetYards on first use and cached (grids.ts)
//   PUT    /holo/calibration/<ship> SAVE (this PC only): body { entry }
//   DELETE /holo/calibration/<ship> RESET (this PC only)
import { createReadStream } from 'node:fs'
import type * as http from 'node:http'
import { fleetyardsHolo, fleetyardsView, type FleetyardsGridsView } from '../../core/hold/fleetyardsGrids'
import { holdFor } from '../../core/hold/grids'
import { isHoloSlug, parseHoloEntry } from '../../core/hold/holoCalibration'
import type { HoldData } from '../../core/hold/types'
import type { HoloCalibrationStore } from './calibrationStore'
import type { HoloGrids, HoloGridsData } from './grids'
import { HOLO_UNAVAILABLE, type HoloModels } from './models'

export const CALIBRATION_LOCAL_ONLY = 'HOLOGRAM CALIBRATION CAN ONLY BE CHANGED ON THIS PC'
/** a calibration entry is a few hundred bytes */
const MAX_BODY = 64 * 1024
const MODEL_PATH = /^\/holo\/([^/]+)\.glb$/
const ENTRY_PATH = /^\/holo\/calibration\/([^/]+)$/
const GRIDS_PATH = /^\/holo\/grids\/([^/]+)\.json$/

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

const json = (req: http.IncomingMessage, res: http.ServerResponse, value: unknown): void => {
  const body = JSON.stringify(value)
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' })
  res.end(req.method === 'HEAD' ? undefined : body)
}

export interface HoloRouteDeps {
  calibration: HoloCalibrationStore
  models: HoloModels
  /** FleetYards' cargo grids, and the reference grid data they are matched to; without them /holo/grids/ is 404 */
  grids?: HoloGrids
  holdData?: HoldData
}

export function createHoloRoutes(deps: HoloRouteDeps): HoloRoutes {
  const { calibration, models } = deps
  /** each ship's view of the grids last fetched: matching runs once per fetch */
  const views = new Map<string, { key: string; view: FleetyardsGridsView }>()

  function gridsView(ship: string, slug: string, got: HoloGridsData, holdData: HoldData): FleetyardsGridsView {
    const key = `${slug}|${got.fetchedAt}`
    const seen = views.get(ship)
    if (seen?.key === key) return seen.view
    const view = fleetyardsView(fleetyardsHolo(slug, holdFor(ship, holdData, 0), holdData, got.grids), got)
    views.set(ship, { key, view })
    return view
  }

  function serveGrids(req: http.IncomingMessage, res: http.ServerResponse, ship: string): void {
    const { grids, holdData } = deps
    // only a ship the shipped file lists a model for: no client can make this PC ask FleetYards for anything else
    if (!grids || !holdData || !Object.hasOwn(calibration.models(), ship)) return text(res, 404, 'Not Found')
    const slug = calibration.models()[ship]!
    void grids
      .get(slug)
      .then((got) => json(req, res, 'error' in got ? fleetyardsView(null, { gameVersion: null, fetchedAt: null }) : gridsView(ship, slug, got, holdData)))
      .catch(() => (res.headersSent ? res.destroy() : json(req, res, fleetyardsView(null, { gameVersion: null, fetchedAt: null }))))
  }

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
    const gridsAt = GRIDS_PATH.exec(url.pathname)
    if (gridsAt) {
      if (!read) return void res.writeHead(405, { Allow: 'GET, HEAD' }).end()
      let ship: string
      try {
        ship = decodeURIComponent(gridsAt[1]!)
      } catch {
        return text(res, 400, 'Bad Request')
      }
      return serveGrids(req, res, ship)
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
