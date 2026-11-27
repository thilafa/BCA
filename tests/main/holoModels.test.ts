import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHoloModels, FLEETYARDS_USER_AGENT, HOLO_UNAVAILABLE, isGlb } from '../../src/main/holo/models'

/** a minimal valid GLB: header plus one JSON chunk */
function glb(json = '{"asset":{"version":"2.0"}}'): Buffer {
  const body = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4, ' '))
  const out = Buffer.alloc(12 + 8 + body.length)
  out.write('glTF', 0, 'ascii')
  out.writeUInt32LE(2, 4)
  out.writeUInt32LE(out.length, 8)
  out.writeUInt32LE(body.length, 12)
  out.writeUInt32LE(0x4e4f534a, 16)
  body.copy(out, 20)
  return out
}

const MODEL_URL = 'https://cdn.fleetyards.example/holo/drak-ironclad-lite.glb'
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')

interface Call {
  url: string
  agent: string | null
}

/** a FleetYards stand-in: the model API answers with the holoLite url, which answers with `file` */
function fakeFleetYards(file: Buffer | (() => Promise<Response>), opts: { api?: () => Response } = {}) {
  const calls: Call[] = []
  let active = 0
  let maxActive = 0
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input)
    calls.push({ url, agent: new Headers(init?.headers).get('User-Agent') })
    active++
    maxActive = Math.max(maxActive, active)
    try {
      await new Promise((r) => setTimeout(r, 5))
      if (url.startsWith('https://api.fleetyards.net/v1/models/')) {
        return opts.api?.() ?? Response.json({ slug: url.split('/').pop(), media: { holoLite: { url: MODEL_URL } } })
      }
      if (url === MODEL_URL) return typeof file === 'function' ? await file() : new Response(new Uint8Array(file))
      return new Response('nope', { status: 404 })
    } finally {
      active--
    }
  }
  return { fetch: fetch as typeof globalThis.fetch, calls, maxActive: () => maxActive }
}

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-holo-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('isGlb', () => {
  it('takes a binary glTF 2 whose header length matches', () => {
    expect(isGlb(glb())).toBe(true)
    expect(isGlb(Buffer.from('<html>not a model</html>'))).toBe(false)
    const short = glb().subarray(0, 18)
    expect(isGlb(short)).toBe(false)
    const v1 = glb()
    v1.writeUInt32LE(1, 4)
    expect(isGlb(v1)).toBe(false)
  })
})

describe('createHoloModels', () => {
  it("fetches the ship's holoLite through the FleetYards model API with BCA's User-Agent, caches it with its sha256", async () => {
    const file = glb()
    const fy = fakeFleetYards(file)
    const models = createHoloModels({ dir, fetch: fy.fetch })
    const got = await models.get('drak-ironclad')
    expect(got).toEqual({ file: join(dir, 'drak-ironclad.glb'), sha256: sha(file), bytes: file.length })
    expect(fy.calls.map((c) => c.url)).toEqual(['https://api.fleetyards.net/v1/models/drak-ironclad', MODEL_URL])
    expect(fy.calls.every((c) => c.agent === FLEETYARDS_USER_AGENT)).toBe(true)
    expect(FLEETYARDS_USER_AGENT).toBe('BCA (open-source Star Citizen hauling assistant; github.com/thilafa/BCA)')
    expect(readFileSync(join(dir, 'drak-ironclad.glb')).equals(file)).toBe(true)
    expect(JSON.parse(readFileSync(join(dir, 'drak-ironclad.json'), 'utf8'))).toMatchObject({ slug: 'drak-ironclad', sha256: sha(file), bytes: file.length, source: MODEL_URL })
  })

  it('serves a cached model without the network, also after a restart', async () => {
    const fy = fakeFleetYards(glb())
    await createHoloModels({ dir, fetch: fy.fetch }).get('drak-ironclad')
    const offline = fakeFleetYards(glb(), { api: () => Response.error() })
    const again = createHoloModels({ dir, fetch: offline.fetch })
    expect(await again.get('drak-ironclad')).toMatchObject({ sha256: sha(glb()) })
    expect(offline.calls).toHaveLength(0)
  })

  it('downloads again when the cached file no longer matches its sha256', async () => {
    const fy = fakeFleetYards(glb())
    await createHoloModels({ dir, fetch: fy.fetch }).get('drak-ironclad')
    writeFileSync(join(dir, 'drak-ironclad.glb'), 'tampered')
    const next = fakeFleetYards(glb())
    expect(await createHoloModels({ dir, fetch: next.fetch }).get('drak-ironclad')).toMatchObject({ sha256: sha(glb()) })
    expect(next.calls).toHaveLength(2)
  })

  it('makes one request at a time, and shares one download between callers of the same slug', async () => {
    const fy = fakeFleetYards(glb())
    const models = createHoloModels({ dir, fetch: fy.fetch })
    const all = await Promise.all([models.get('drak-ironclad'), models.get('drak-ironclad'), models.get('rsi-galaxy'), models.get('crus-c2-hercules')])
    expect(all.every((r) => 'file' in r)).toBe(true)
    expect(fy.maxActive()).toBe(1)
    // 3 slugs: one API call and one model download each
    expect(fy.calls).toHaveLength(6)
  })

  it('refuses a file that is not glTF, keeps nothing, and reports HOLOGRAM UNAVAILABLE', async () => {
    const fy = fakeFleetYards(Buffer.from('<html>maintenance</html>'))
    const models = createHoloModels({ dir, fetch: fy.fetch })
    expect(await models.get('drak-ironclad')).toEqual({ error: HOLO_UNAVAILABLE })
    expect(existsSync(join(dir, 'drak-ironclad.glb'))).toBe(false)
    expect(HOLO_UNAVAILABLE).toBe('HOLOGRAM UNAVAILABLE')
  })

  it('never throws: offline, an HTTP error, a missing holoLite or a bad url all report HOLOGRAM UNAVAILABLE', async () => {
    const cases: (() => Response)[] = [
      () => Response.error(),
      () => new Response('down', { status: 503 }),
      () => Response.json({ media: {} }),
      () => Response.json({ media: { holoLite: { url: 'http://insecure.example/x.glb' } } }),
      () => new Response('not json')
    ]
    for (const api of cases) {
      const fy = fakeFleetYards(glb(), { api })
      expect(await createHoloModels({ dir, fetch: fy.fetch }).get('drak-ironclad')).toEqual({ error: HOLO_UNAVAILABLE })
    }
    const throwing = (async () => {
      throw new Error('getaddrinfo ENOTFOUND')
    }) as typeof globalThis.fetch
    expect(await createHoloModels({ dir, fetch: throwing }).get('drak-ironclad')).toEqual({ error: HOLO_UNAVAILABLE })
  })

  it('refuses a model larger than the limit', async () => {
    const fy = fakeFleetYards(glb('{"asset":{"version":"2.0"},"pad":"' + 'x'.repeat(200) + '"}'))
    expect(await createHoloModels({ dir, fetch: fy.fetch, maxBytes: 100 }).get('drak-ironclad')).toEqual({ error: HOLO_UNAVAILABLE })
  })

  it('waits before asking FleetYards again after a failure', async () => {
    let t = 0
    const fy = fakeFleetYards(glb(), { api: () => Response.error() })
    const models = createHoloModels({ dir, fetch: fy.fetch, now: () => t, retryMs: 60_000 })
    await models.get('drak-ironclad')
    await models.get('drak-ironclad')
    expect(fy.calls).toHaveLength(1)
    t = 60_000
    await models.get('drak-ironclad')
    expect(fy.calls).toHaveLength(2)
  })

  it('takes only a well-formed slug', async () => {
    const fy = fakeFleetYards(glb())
    expect(await createHoloModels({ dir, fetch: fy.fetch }).get('../secrets')).toEqual({ error: HOLO_UNAVAILABLE })
    expect(fy.calls).toHaveLength(0)
  })
})
