import * as http from 'node:http'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HoloEntry } from '@core/hold/holoCalibration'
import type { FleetyardsGrid } from '@core/hold/fleetyardsGrids'
import type { HoldData } from '@core/hold/types'
import { createHoloCalibrationStore } from '../../src/main/holo/calibrationStore'
import { FLEETYARDS_GRIDS_UNAVAILABLE, type HoloGrids } from '../../src/main/holo/grids'
import { HOLO_UNAVAILABLE, type HoloModels } from '../../src/main/holo/models'
import { CALIBRATION_LOCAL_ONLY, createHoloRoutes } from '../../src/main/holo/routes'

const entry = (over: Partial<HoloEntry> = {}): HoloEntry => ({
  slug: 'drak-ironclad',
  verified: false,
  model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] },
  grids: { 'hold-1': { x: -6.25, y: -6.75, z: -7, rotY: 0 } },
  ...over
})

let dir: string
let shippedFile: string
let overrideFile: string
let server: http.Server
let port: number
let local: boolean
let models: HoloModels & { get: ReturnType<typeof vi.fn> }
let grids: HoloGrids & { get: ReturnType<typeof vi.fn> }

// synthetic reference grid data: one main grid on the Ironclad and Hull B each
const holdData: HoldData = {
  grids: {
    ships: {
      'Drake Ironclad': { layout: 'sccargo', grids: [{ id: 'hold-1', name: 'Hold 1', x: 0, y: 0, z: 0, w: 6, l: 10, h: 6, scu: 360 }] },
      'MISC Hull B': { layout: 'sccargo', grids: [{ id: 'hold-1', name: 'Hold 1', x: 0, y: 0, z: 0, w: 2, l: 8, h: 2, scu: 32 }] }
    }
  },
  faces: { gridFaces: [] }
}
// a synthetic FleetYards grid the Ironclad's hold-1 matches
const FY_GRID: FleetyardsGrid = { name: 'hardpoint_cargogrid_rear_left', port: null, position: [-6.5, -2.325, 0.875], rotation: [0, 0, 0, 1], size: [7.5, 7.5, 12.5], capacity: 360 }

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'bca-holo-routes-'))
  shippedFile = join(dir, 'holo-calibration.json')
  overrideFile = join(dir, 'user', 'holo-calibration.json')
  writeFileSync(
    shippedFile,
    JSON.stringify({
      ships: { 'Drake Ironclad': entry(), 'RSI Galaxy': entry({ slug: 'rsi-galaxy', grids: {} }) },
      // a ship with a model and no calibration (estimated on the client); a bad slug is left out
      models: { 'MISC Hull B': 'misc-hull-b', 'Drake Ironclad': 'drak-ironclad', Bad: '../x' }
    })
  )
  writeFileSync(join(dir, 'model.glb'), 'GLB-BYTES')
  models = {
    get: vi.fn(async (slug: string) =>
      slug === 'drak-ironclad' || slug === 'misc-hull-b' ? { file: join(dir, 'model.glb'), sha256: 'abc123', bytes: 9 } : { error: HOLO_UNAVAILABLE }
    )
  }
  grids = {
    get: vi.fn(async (slug: string) =>
      slug === 'drak-ironclad'
        ? { slug, fetchedAt: '2026-11-30T12:00:00.000Z', gameVersion: '4.10.3-live.1', grids: [FY_GRID] }
        : slug === 'misc-hull-b'
          ? { slug, fetchedAt: '2026-11-30T12:00:00.000Z', gameVersion: null, grids: [FY_GRID, { ...FY_GRID, name: 'folded', position: [-6, -2, 0] as FleetyardsGrid['position'] }] }
          : { error: FLEETYARDS_GRIDS_UNAVAILABLE }
    )
  }
  local = true
  const calibration = createHoloCalibrationStore({ shippedFile, overrideFile })
  const handle = createHoloRoutes({ calibration, models, grids, holdData })
  server = http.createServer((req, res) => handle(req, res, new URL(req.url!, 'http://localhost'), local))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  port = (server.address() as { port: number }).port
})
afterEach(async () => {
  await new Promise((r) => server.close(r))
  rmSync(dir, { recursive: true, force: true })
})

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers: { 'Content-Type': 'application/json', ...headers } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks).toString() }))
    })
    req.on('error', reject)
    req.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body))
  })
}

describe('GET /holo/calibration.json', () => {
  it('lists the shipped entries, with the user override applied and named', async () => {
    let r = await call('GET', '/holo/calibration.json')
    expect(r.status).toBe(200)
    expect(r.headers['cache-control']).toBe('no-cache')
    expect(JSON.parse(r.body)).toEqual({
      ships: { 'Drake Ironclad': entry(), 'RSI Galaxy': entry({ slug: 'rsi-galaxy', grids: {} }) },
      overridden: [],
      models: { 'MISC Hull B': 'misc-hull-b', 'Drake Ironclad': 'drak-ironclad', 'RSI Galaxy': 'rsi-galaxy' }
    })
    const moved = entry({ grids: { 'hold-1': { x: 1, y: 2, z: 3, rotY: 90 } } })
    expect((await call('PUT', `/holo/calibration/${encodeURIComponent('Drake Ironclad')}`, { entry: moved })).status).toBe(204)
    r = await call('GET', '/holo/calibration.json')
    expect(JSON.parse(r.body)).toMatchObject({ ships: { 'Drake Ironclad': { ...moved, source: 'user' } }, overridden: ['Drake Ironclad'] })
  })
})

describe('GET /holo/<slug>.glb', () => {
  it('serves a listed ship model as glTF binary with its sha256 as the ETag', async () => {
    const r = await call('GET', '/holo/drak-ironclad.glb')
    expect(r.status).toBe(200)
    expect(r.headers['content-type']).toBe('model/gltf-binary')
    expect(r.headers.etag).toBe('"abc123"')
    expect(r.body).toBe('GLB-BYTES')
    expect((await call('GET', '/holo/drak-ironclad.glb', undefined, { 'If-None-Match': '"abc123"' })).status).toBe(304)
  })

  it('serves the model of a ship listed only under models (its hologram is estimated)', async () => {
    expect((await call('GET', '/holo/misc-hull-b.glb')).status).toBe(200)
    expect(models.get).toHaveBeenCalledWith('misc-hull-b')
  })

  it('never asks for a slug the calibration file does not list', async () => {
    for (const path of ['/holo/aegs-idris-p.glb', '/holo/..%2Fsecrets.glb', '/holo/DRAK-IRONCLAD.glb']) {
      expect((await call('GET', path)).status).toBe(404)
    }
    expect(models.get).not.toHaveBeenCalled()
  })

  it('reports HOLOGRAM UNAVAILABLE when the model cannot be had', async () => {
    const r = await call('GET', '/holo/rsi-galaxy.glb')
    expect(r.status).toBe(503)
    expect(r.body).toBe(HOLO_UNAVAILABLE)
  })
})

describe('GET /holo/grids/<ship>.json', () => {
  const path = (ship: string): string => `/holo/grids/${encodeURIComponent(ship)}.json`

  it("matches FleetYards' grids to the ship's and serves the placements, the bow and what matched", async () => {
    const r = await call('GET', path('Drake Ironclad'))
    expect(r.status).toBe(200)
    expect(r.headers['cache-control']).toBe('no-cache')
    expect(JSON.parse(r.body)).toEqual({
      status: 'ok',
      reason: null,
      gameVersion: '4.10.3-live.1',
      fetchedAt: '2026-11-30T12:00:00.000Z',
      entry: {
        slug: 'drak-ironclad',
        verified: false,
        model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] },
        grids: { 'hold-1': { x: -6.5, y: -6.075, z: 0.875, rotY: 0 } },
        source: 'fleetyards',
        gameVersion: '4.10.3-live.1'
      },
      fore: { face: 'z-', known: false },
      conflict: false,
      matched: [{ grid: 'hold-1', fleetyards: 'hardpoint_cargogrid_rear_left' }],
      unmatchedGrids: [],
      unmatchedFleetyards: [],
      skipped: []
    })
    expect(grids.get).toHaveBeenCalledWith('drak-ironclad')
    // matched once per fetch
    await call('GET', path('Drake Ironclad'))
    expect((await call('HEAD', path('Drake Ironclad'))).body).toBe('')
  })

  it('says why the grids cannot be used, or cannot be had', async () => {
    expect(JSON.parse((await call('GET', path('MISC Hull B'))).body)).toMatchObject({ status: 'unusable', reason: 'folded', entry: null })
    expect(JSON.parse((await call('GET', path('RSI Galaxy'))).body)).toMatchObject({ status: 'unavailable', reason: 'unavailable', entry: null })
  })

  it('never asks about a ship the calibration file lists no model for', async () => {
    expect((await call('GET', path('Bad'))).status).toBe(404)
    expect((await call('GET', path('toString'))).status).toBe(404)
    expect((await call('GET', '/holo/grids/%E0%A4%A.json')).status).toBe(400)
    expect((await call('PUT', path('Drake Ironclad'))).status).toBe(405)
    expect(grids.get).not.toHaveBeenCalled()
  })
})

describe('changing the calibration', () => {
  const path = `/holo/calibration/${encodeURIComponent('Drake Ironclad')}`

  it('SAVE writes the override to userData; RESET removes it', async () => {
    const moved = entry({ verified: true, grids: { 'hold-1': { x: 0, y: 0, z: 0, rotY: 180 } } })
    expect((await call('PUT', path, { entry: moved })).status).toBe(204)
    expect(JSON.parse(readFileSync(overrideFile, 'utf8')).ships['Drake Ironclad']).toEqual({ ...moved, source: 'user' })
    expect((await call('DELETE', path)).status).toBe(204)
    expect(JSON.parse(readFileSync(overrideFile, 'utf8')).ships).toEqual({})
    expect(JSON.parse((await call('GET', '/holo/calibration.json')).body).ships['Drake Ironclad']).toEqual(entry())
  })

  it('SAVE on an estimated ship makes a user calibration that wins over the estimate; RESET brings the estimate back', async () => {
    const hull = `/holo/calibration/${encodeURIComponent('MISC Hull B')}`
    const mine = entry({ slug: 'misc-hull-b', source: 'estimate', seed: true, grids: { 'hull-b-1': { x: 0, y: -2, z: 4, rotY: 0 } } })
    expect((await call('PUT', hull, { entry: mine })).status).toBe(204)
    const body = JSON.parse((await call('GET', '/holo/calibration.json')).body) as { ships: Record<string, unknown>; overridden: string[] }
    const { seed: _seed, ...saved } = mine
    expect(body.ships['MISC Hull B']).toEqual({ ...saved, source: 'user' })
    expect(body.overridden).toEqual(['MISC Hull B'])
    expect((await call('PUT', hull, { entry: entry() })).status).toBe(400)
    expect((await call('DELETE', hull)).status).toBe(204)
    expect(JSON.parse((await call('GET', '/holo/calibration.json')).body).ships['MISC Hull B']).toBeUndefined()
  })

  it('refuses a LAN device', async () => {
    local = false
    for (const [method, body] of [['PUT', { entry: entry() }], ['DELETE', undefined]] as const) {
      const r = await call(method, path, body)
      expect(r.status).toBe(403)
      expect(r.body).toBe(CALIBRATION_LOCAL_ONLY)
    }
  })

  it('refuses a malformed entry, another slug, an unlisted ship or a body that is too large', async () => {
    expect((await call('PUT', path, { entry: { slug: 'drak-ironclad' } })).status).toBe(400)
    expect((await call('PUT', path, 'not json')).status).toBe(400)
    expect((await call('PUT', path, { entry: entry({ slug: 'aegs-idris-p' }) })).status).toBe(400)
    expect((await call('PUT', `/holo/calibration/${encodeURIComponent('Aegis Idris-P')}`, { entry: entry() })).status).toBe(404)
    expect((await call('PUT', path, { entry: entry(), pad: 'x'.repeat(70_000) })).status).toBe(413)
  })

  it('an inherited name (toString, constructor) is no ship', async () => {
    for (const name of ['toString', 'constructor', '__proto__']) {
      expect((await call('DELETE', `/holo/calibration/${name}`)).status, name).toBe(404)
      expect((await call('PUT', `/holo/calibration/${name}`, { entry: entry() })).status, name).toBe(404)
    }
  })

  it('a corrupt override file is ignored, never fatal', async () => {
    writeFileSync(join(dir, 'user-bad.json'), '{oops')
    const store = createHoloCalibrationStore({ shippedFile, overrideFile: join(dir, 'user-bad.json') })
    expect(store.get()['Drake Ironclad']).toEqual(entry())
  })
})

it('answers unknown paths and methods plainly', async () => {
  expect((await call('GET', '/holo/nothing')).status).toBe(404)
  expect((await call('POST', '/holo/drak-ironclad.glb')).status).toBe(405)
})
