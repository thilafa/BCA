import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { DEFAULT_COSTS, type CostSettings } from '../core/plan/travel'
import { quarantine, writeFileAtomic } from './persistence'

export interface Settings {
  logPath: string | null
  channel: string
  costs: CostSettings
  lan: { enabled: boolean; port: number; token: string }
}

/** Static defaults; the LAN token is empty here and generated per install by createDefaultSettings. */
export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  logPath: null,
  channel: 'LIVE',
  costs: Object.freeze({ ...DEFAULT_COSTS }),
  lan: Object.freeze({ enabled: false, port: 4787, token: '' })
})

const generateToken = (): string => crypto.randomBytes(18).toString('base64url')

export function createDefaultSettings(): Settings {
  return {
    logPath: DEFAULT_SETTINGS.logPath,
    channel: DEFAULT_SETTINGS.channel,
    costs: { ...DEFAULT_SETTINGS.costs },
    lan: { ...DEFAULT_SETTINGS.lan, token: generateToken() }
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Keeps only keys present in `defaults`, taking file values of the same primitive type. */
function mergeKnown<T extends object>(defaults: T, over: unknown): T {
  const out = { ...defaults } as Record<string, unknown>
  if (isObject(over)) {
    for (const key of Object.keys(defaults)) {
      const value = over[key]
      if (typeof value === typeof out[key]) out[key] = value
    }
  }
  return out as T
}

function merge(raw: unknown): Settings {
  const base = createDefaultSettings()
  if (!isObject(raw)) return base
  const lan = mergeKnown(base.lan, raw.lan)
  if (lan.token === '') lan.token = base.lan.token
  return {
    logPath: typeof raw.logPath === 'string' ? raw.logPath : null,
    channel: typeof raw.channel === 'string' ? raw.channel : base.channel,
    costs: mergeKnown(base.costs, raw.costs),
    lan
  }
}

export function loadSettings(file: string): Settings {
  let raw: unknown = undefined
  let exists = true
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') exists = false
    else quarantine(file)
  }
  const settings = merge(raw)
  const hadToken = isObject(raw) && isObject(raw.lan) && typeof raw.lan.token === 'string' && raw.lan.token !== ''
  if (!exists || !hadToken) {
    // Persist immediately so the generated token stays stable across loads.
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(settings), 'utf8')
  }
  return settings
}

export function saveSettings(file: string, s: Settings): Promise<void> {
  return writeFileAtomic(file, JSON.stringify(s))
}
