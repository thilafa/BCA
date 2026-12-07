// The paired LAN devices BCA remembers, kept on the PC in userData/devices.json (no database), so Connections lists
// one that is not connected now as "paired · not connected now" (spec §9). Each device keeps a random id in its own
// browser storage and sends it with screen.view; PC windows are not devices. Loaded tolerantly as settings.json is.
import { createHash } from 'node:crypto'
import { isViewId, type ViewId } from '../shared/nav'
import type { AwayDevice, ScreenKind } from '../shared/protocol'
import { debouncedSaver, isObject, quarantine, readIfExists, writeFileAtomic } from './persistence'

/** the devices kept, last seen first: an older one is dropped, never one connected now (the list may pass it then) */
export const DEVICES_KEEP = 50

type DeviceKind = Exclude<ScreenKind, 'window'>

/** what BCA keeps of a device */
interface DeviceRecord {
  id: string
  kind: DeviceKind
  view: ViewId
  hud: 'ship' | 'foot' | null
  firstSeen: string
  lastSeen: string
}

export interface DeviceStore {
  /** the device told what it shows now (screen.view) */
  seen(id: string, now: { kind: DeviceKind; view: ViewId; hud: 'ship' | 'foot' | null }): void
  /** its connection closed: it was last seen now */
  left(id: string): void
  /** the remembered devices whose id is not in `connected`, last seen first */
  away(connected: ReadonlySet<string>): AwayDevice[]
  /** forgets the device of an AwayDevice id; false when there is none */
  forget(awayId: string): boolean
  /** saves now (on quit) */
  flush(): Promise<void>
}

/** a device id as a device sends it: 8-64 letters, digits, `-` or `_` (a UUID fits) */
export const isDeviceId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v)

const DEVICE_KINDS: readonly string[] = ['tablet', 'phone', 'browser']
const isIso = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v))

const isRecord = (v: unknown): v is DeviceRecord =>
  isObject(v) &&
  isDeviceId(v['id']) &&
  typeof v['kind'] === 'string' &&
  DEVICE_KINDS.includes(v['kind']) &&
  isViewId(v['view']) &&
  (v['hud'] === null || v['hud'] === 'ship' || v['hud'] === 'foot') &&
  isIso(v['firstSeen']) &&
  isIso(v['lastSeen'])

/** the id Connections shows for a device: its own id stays with it (a LAN page could otherwise pose as another) */
const awayId = (id: string): string => createHash('sha256').update(id).digest('hex').slice(0, 16)

const byLastSeen = (a: DeviceRecord, b: DeviceRecord): number => (a.lastSeen < b.lastSeen ? 1 : a.lastSeen > b.lastSeen ? -1 : 0)

/**
 * The saved devices and whether the file may be written. No file: none. A file that is no JSON or no object is moved
 * aside as `.bad`; malformed entries are dropped one by one. A file that cannot be read at all is left untouched and
 * never saved over.
 */
function read(file: string): { devices: Map<string, DeviceRecord>; writable: boolean; error: unknown } {
  const devices = new Map<string, DeviceRecord>()
  let text: string | null
  try {
    text = readIfExists(file)
  } catch (e) {
    return { devices, writable: false, error: e }
  }
  if (text === null) return { devices, writable: true, error: null }
  let raw: unknown
  try {
    raw = JSON.parse(text)
    if (!isObject(raw)) throw new Error('devices.json is not an object')
  } catch (e) {
    quarantine(file)
    return { devices, writable: true, error: e }
  }
  const list = Array.isArray(raw['devices']) ? raw['devices'] : []
  for (const d of list.filter(isRecord).sort(byLastSeen).slice(0, DEVICES_KEEP)) {
    devices.set(d.id, { id: d.id, kind: d.kind, view: d.view, hud: d.hud, firstSeen: d.firstSeen, lastSeen: d.lastSeen })
  }
  return { devices, writable: true, error: null }
}

export function createDeviceStore(opts: { file: string; debounceMs: number; onError: (e: unknown) => void; now?: () => Date }): DeviceStore {
  const now = opts.now ?? (() => new Date())
  const loaded = read(opts.file)
  if (loaded.error !== null) opts.onError(loaded.error)
  const devices = loaded.devices
  /** the devices connected now: seen and not left since (the server calls left once its last screen closed) */
  const connected = new Set<string>()
  const save = (): Promise<void> =>
    loaded.writable ? writeFileAtomic(opts.file, JSON.stringify({ version: 1, devices: [...devices.values()].sort(byLastSeen) })) : Promise.resolve()
  const saver = debouncedSaver(save, opts.debounceMs, opts.onError)

  return {
    seen(id, { kind, view, hud }) {
      const at = now().toISOString()
      devices.set(id, { id, kind, view, hud, firstSeen: devices.get(id)?.firstSeen ?? at, lastSeen: at })
      connected.add(id)
      // room is made from the oldest away devices only: a device connected now is never dropped
      const over = devices.size - DEVICES_KEEP
      if (over > 0) {
        const oldestAway = [...devices.values()].filter((d) => !connected.has(d.id)).sort(byLastSeen).reverse().slice(0, over)
        for (const d of oldestAway) devices.delete(d.id)
      }
      saver.schedule()
    },
    left(id) {
      connected.delete(id)
      const d = devices.get(id)
      if (!d) return
      d.lastSeen = now().toISOString()
      saver.schedule()
    },
    away(connected) {
      return [...devices.values()]
        .filter((d) => !connected.has(d.id))
        .sort(byLastSeen)
        .map((d) => ({ id: awayId(d.id), kind: d.kind, view: d.view, hud: d.hud, lastSeen: d.lastSeen }))
    },
    forget(id) {
      const d = [...devices.values()].find((x) => awayId(x.id) === id)
      if (!d) return false
      devices.delete(d.id)
      saver.schedule()
      return true
    },
    flush: () => saver.flush()
  }
}
