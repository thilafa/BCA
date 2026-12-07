// The paired LAN devices BCA remembers (Connections' "paired · not connected now"), kept in userData/devices.json:
// a round trip through the file, a tolerant load, the cap, the away list and FORGET.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDeviceStore, DEVICES_KEEP, isDeviceId } from '../../src/main/deviceStore'

let dir: string
let file: string
let clock: number
const now = (): Date => new Date(clock)
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bca-devices-'))
  file = join(dir, 'devices.json')
  clock = Date.parse('2026-12-06T10:00:00.000Z')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const open = (onError = vi.fn()) => createDeviceStore({ file, now, debounceMs: 5, onError })
const PHONE = 'phone-0123456789abcdef'
const TABLET = 'tablet-0123456789abcdef'

describe('isDeviceId', () => {
  it('takes 8 to 64 letters, digits, - or _', () => {
    expect(isDeviceId('0f8fad5b-d9cb-469f-a165-70867728950e')).toBe(true)
    expect(isDeviceId('a'.repeat(8))).toBe(true)
    expect(isDeviceId('a'.repeat(64))).toBe(true)
    expect(isDeviceId('a'.repeat(7))).toBe(false)
    expect(isDeviceId('a'.repeat(65))).toBe(false)
    expect(isDeviceId('abc def ghi')).toBe(false)
    expect(isDeviceId('../../etc/passwd')).toBe(false)
    expect(isDeviceId(12345678)).toBe(false)
    expect(isDeviceId(null)).toBe(false)
  })
})

describe('device store', () => {
  it('starts empty without a file, and reports nothing', () => {
    const onError = vi.fn()
    expect(open(onError).away(new Set())).toEqual([])
    expect(onError).not.toHaveBeenCalled()
  })

  it('remembers a device with its kind, last view, first and last seen, through the file', async () => {
    const a = open()
    a.seen(PHONE, { kind: 'phone', view: 'cargo/route', hud: null })
    clock += 60_000
    a.seen(PHONE, { kind: 'phone', view: 'hud', hud: 'foot' })
    clock += 60_000
    a.left(PHONE)
    await a.flush()
    const saved = JSON.parse(readFileSync(file, 'utf8')) as { version: number; devices: unknown[] }
    expect(saved).toEqual({
      version: 1,
      devices: [{ id: PHONE, kind: 'phone', view: 'hud', hud: 'foot', firstSeen: '2026-12-06T10:00:00.000Z', lastSeen: '2026-12-06T10:02:00.000Z' }]
    })
    const b = open()
    expect(b.away(new Set()).map(({ id: _id, ...d }) => d)).toEqual([{ kind: 'phone', view: 'hud', hud: 'foot', lastSeen: '2026-12-06T10:02:00.000Z' }])
  })

  it('saves once after a burst of changes', async () => {
    const a = open()
    a.seen(PHONE, { kind: 'phone', view: 'home', hud: null })
    a.seen(PHONE, { kind: 'phone', view: 'settings', hud: null })
    expect(existsSync(file)).toBe(false)
    await vi.waitFor(() => expect(existsSync(file)).toBe(true))
    expect(readFileSync(file, 'utf8')).toContain('"settings"')
  })

  it('lists the devices not connected now, last seen first, under an id that is not theirs', () => {
    const a = open()
    a.seen(PHONE, { kind: 'phone', view: 'hud', hud: 'ship' })
    clock += 1000
    a.seen(TABLET, { kind: 'tablet', view: 'cargo/hold', hud: null })
    const away = a.away(new Set())
    expect(away.map((d) => d.kind)).toEqual(['tablet', 'phone'])
    expect(away.map((d) => d.id)).not.toContain(PHONE)
    expect(away.map((d) => d.id)).not.toContain(TABLET)
    expect(new Set(away.map((d) => d.id)).size).toBe(2)
    expect(a.away(new Set([TABLET])).map((d) => d.kind)).toEqual(['phone'])
  })

  it('forgets a device by its away id, and the file follows', async () => {
    const a = open()
    a.seen(PHONE, { kind: 'phone', view: 'home', hud: null })
    a.seen(TABLET, { kind: 'tablet', view: 'home', hud: null })
    const phone = a.away(new Set()).find((d) => d.kind === 'phone')!
    expect(a.forget(phone.id)).toBe(true)
    expect(a.forget(phone.id)).toBe(false)
    expect(a.forget('nobody')).toBe(false)
    expect(a.away(new Set()).map((d) => d.kind)).toEqual(['tablet'])
    await a.flush()
    expect(open().away(new Set()).map((d) => d.kind)).toEqual(['tablet'])
  })

  it(`keeps the ${DEVICES_KEEP} last seen, dropping the oldest of those away`, async () => {
    const a = open()
    for (let i = 0; i < DEVICES_KEEP + 3; i++) {
      clock += 1000
      const id = `device-${String(i).padStart(4, '0')}`
      a.seen(id, { kind: 'tablet', view: 'home', hud: null })
      a.left(id)
    }
    expect(a.away(new Set())).toHaveLength(DEVICES_KEEP)
    await a.flush()
    const saved = JSON.parse(readFileSync(file, 'utf8')) as { devices: { id: string }[] }
    expect(saved.devices).toHaveLength(DEVICES_KEEP)
    expect(saved.devices.map((d) => d.id)).not.toContain('device-0000')
    expect(saved.devices.map((d) => d.id)).toContain(`device-${String(DEVICES_KEEP + 2).padStart(4, '0')}`)
  })

  it('never drops a device that is connected now, however long ago it was last seen', async () => {
    const a = open()
    a.seen(PHONE, { kind: 'phone', view: 'hud', hud: 'ship' }) // connected all along, the oldest last seen
    for (let i = 0; i < DEVICES_KEEP + 3; i++) {
      clock += 1000
      const id = `device-${String(i).padStart(4, '0')}`
      a.seen(id, { kind: 'tablet', view: 'home', hud: null })
      a.left(id)
    }
    const all = a.away(new Set())
    expect(all).toHaveLength(DEVICES_KEEP)
    expect(a.away(new Set([PHONE]))).toHaveLength(DEVICES_KEEP - 1)
    await a.flush()
    const saved = JSON.parse(readFileSync(file, 'utf8')) as { devices: { id: string }[] }
    expect(saved.devices.map((d) => d.id)).toContain(PHONE)
    // the away devices made room instead: the oldest of them went
    expect(saved.devices.map((d) => d.id)).not.toContain('device-0003')
    expect(saved.devices.map((d) => d.id)).toContain('device-0004')
  })

  it('with every device connected the list may pass the cap; the next device seen makes room only from the away ones', async () => {
    const a = open()
    for (let i = 0; i < DEVICES_KEEP + 1; i++) {
      clock += 1000
      a.seen(`device-${String(i).padStart(4, '0')}`, { kind: 'tablet', view: 'home', hud: null }) // all connected
    }
    expect(a.away(new Set())).toHaveLength(DEVICES_KEEP + 1)
    clock += 1000
    a.left('device-0007')
    clock += 1000
    a.seen(TABLET, { kind: 'tablet', view: 'cargo/route', hud: null })
    expect(a.away(new Set())).toHaveLength(DEVICES_KEEP + 1)
    await a.flush()
    const saved = (JSON.parse(readFileSync(file, 'utf8')) as { devices: { id: string }[] }).devices.map((d) => d.id)
    // device-0007, the only one away, went; the connected device-0000, older, stayed
    expect(saved).not.toContain('device-0007')
    expect(saved).toContain('device-0000')
    expect(saved).toContain(TABLET)
  })

  it('drops malformed entries one by one, and starts empty from a file that is no JSON (kept aside as .bad)', () => {
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        devices: [
          { id: PHONE, kind: 'phone', view: 'hud', hud: 'ship', firstSeen: '2026-12-01T10:00:00.000Z', lastSeen: '2026-12-02T10:00:00.000Z' },
          { id: 'bad id!', kind: 'phone', view: 'hud', hud: null, firstSeen: 'x', lastSeen: 'y' },
          { id: TABLET, kind: 'window', view: 'home', hud: null, firstSeen: '2026-12-01T10:00:00.000Z', lastSeen: '2026-12-02T10:00:00.000Z' },
          { id: 'tablet-2-abcdefgh', kind: 'tablet', view: 'nowhere', hud: null, firstSeen: '2026-12-01T10:00:00.000Z', lastSeen: '2026-12-02T10:00:00.000Z' },
          'junk'
        ]
      })
    )
    expect(open().away(new Set()).map((d) => d.kind)).toEqual(['phone'])

    writeFileSync(file, '{ not json')
    const onError = vi.fn()
    expect(open(onError).away(new Set())).toEqual([])
    expect(onError).toHaveBeenCalledTimes(1)
    expect(existsSync(`${file}.bad`)).toBe(true)
  })

  it('never saves over a file it could not read', async () => {
    // a directory where the file should be: it exists, and reading it fails
    rmSync(file, { force: true })
    const { mkdirSync } = await import('node:fs')
    mkdirSync(file)
    const onError = vi.fn()
    const a = open(onError)
    expect(onError).toHaveBeenCalledTimes(1)
    a.seen(PHONE, { kind: 'phone', view: 'home', hud: null })
    await a.flush()
    expect(a.away(new Set())).toHaveLength(1)
    expect(existsSync(join(file, 'devices.json'))).toBe(false)
  })
})
