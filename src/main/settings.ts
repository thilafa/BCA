import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import { DEFAULT_COSTS, type CostSettings } from '../core/plan/travel'
import { isObject, quarantine, writeFileAtomic, writeFileAtomicSync } from './persistence'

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

function validValue(key: string, value: unknown): boolean {
  if (typeof value !== 'number') return true
  if (!Number.isFinite(value)) return false
  if (key === 'port') return Number.isInteger(value) && value >= 1 && value <= 65535
  if (key === 'nearFullPct' || key === 'nearEmptyPct') return value >= 0 && value <= 1
  return value >= 0
}

/**
 * Returns `current` with the patch's known cost fields applied; unknown keys are ignored.
 * Throws when a known field is not a finite number >= 0 (near-full/near-empty also <= 1).
 */
export function applyCostsPatch(current: CostSettings, patch: Record<string, unknown>): CostSettings {
  const out = { ...current }
  for (const key of Object.keys(current) as (keyof CostSettings)[]) {
    if (!(key in patch)) continue
    const value = patch[key]
    if (typeof value !== 'number' || !validValue(key, value)) {
      const range = key === 'nearFullPct' || key === 'nearEmptyPct' ? 'between 0 and 1' : '>= 0'
      throw new Error(`costs.${key} must be a finite number ${range}`)
    }
    out[key] = value
  }
  return out
}

/** Keeps only keys present in `defaults`, taking file values of the same primitive type. */
function mergeKnown<T extends object>(defaults: T, over: unknown): T {
  const out = { ...defaults } as Record<string, unknown>
  if (isObject(over)) {
    for (const key of Object.keys(defaults)) {
      const value = over[key]
      if (typeof value === typeof out[key] && validValue(key, value)) out[key] = value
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
  if (exists && raw !== undefined && !isObject(raw)) quarantine(file)
  const settings = merge(raw)
  const hadToken = isObject(raw) && isObject(raw.lan) && typeof raw.lan.token === 'string' && raw.lan.token !== ''
  if (!exists || !hadToken) {
    // Persist immediately so the generated token stays stable across loads.
    try {
      writeFileAtomicSync(file, JSON.stringify(settings))
    } catch {
      // read-only location: keep running with the in-memory settings
    }
  }
  return settings
}

export function saveSettings(file: string, s: Settings): Promise<void> {
  return writeFileAtomic(file, JSON.stringify(s))
}
