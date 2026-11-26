import { matchLocation, normalize } from '../data/match'
import type { ReferenceData, Ship } from '../data/reference'
import { BOX_SIZES, type AppState } from '../model/types'
import { allowedBoxSizes } from '../plan/boxes'
import type { RawRead, ReadFields } from './types'

const MIN_CONFIDENCE = 0.8

/** "184,250 aUEC", "184.250" -> 184250. Only whole numbers with thousands groups; "1.2M" is not guessed. */
function parseReward(text: string | null): number | null {
  const t = (text ?? '').replace(/\s*a?uec\s*$/i, '').trim()
  if (!/^\d{1,3}(?:[,. ]\d{3})+$|^\d+$/.test(t)) return null
  const n = Number(t.replace(/[,. ]/g, ''))
  return n > 0 ? n : null
}

/** "0/64" -> 64 (the total); "64 SCU" -> 64. */
function parseScu(text: string | null): number | null {
  const m = /^\s*(?:\d+\s*\/\s*)?(\d+)\s*(?:scu)?\s*$/i.exec(text ?? '')
  const n = m ? Number(m[1]) : 0
  return n > 0 ? n : null
}

function parseMaxBox(text: string | null, ship: Ship | null): number | null {
  const m = /^\s*(\d+)\s*(?:scu)?\s*$/i.exec(text ?? '')
  if (!m) return null
  const n = Number(m[1])
  return (BOX_SIZES as readonly number[]).includes(n) && allowedBoxSizes(ship).includes(n) ? n : null
}

const clean = (s: string | null): string | null => s?.trim() || null

export function normalizeRead(raw: RawRead, ref: ReferenceData, ship: Ship | null): ReadFields {
  const uncertain: string[] = []
  // a field is uncertain when its value could not be established or the engine was not confident
  const flag = (path: string, confidenceKey: string, ok: boolean): void => {
    if (!ok || (raw.confidence[confidenceKey] ?? 0) < MIN_CONFIDENCE) uncertain.push(path)
  }

  const title = clean(raw.title)
  flag('title', 'title', title !== null)

  const reward = parseReward(raw.reward)
  flag('reward', 'reward', reward !== null)

  const maxBoxSize = parseMaxBox(raw.maxBoxSize, ship)
  flag('maxBoxSize', 'maxBoxSize', maxBoxSize !== null)

  const objectives = raw.objectives.map((o, i) => {
    const p = `objectives.${i}`

    const text = clean(o.commodity)
    const known = text === null ? undefined : ref.commodities.find((c) => c.name.toLowerCase() === text.toLowerCase())
    flag(`${p}.commodity`, `${p}.commodity`, known !== undefined)

    const scuTotal = parseScu(o.scu)
    flag(`${p}.scuTotal`, `${p}.scu`, scuTotal !== null)

    const rawPickup = clean(o.pickup)
    const pickupId = rawPickup === null ? null : (matchLocation(rawPickup, ref.locations)?.id ?? null)
    flag(`${p}.pickup`, `${p}.pickup`, pickupId !== null)

    const rawDestination = clean(o.destination)
    const destinationId = rawDestination === null ? null : (matchLocation(rawDestination, ref.locations)?.id ?? null)
    flag(`${p}.destination`, `${p}.destination`, destinationId !== null)

    return { commodity: known?.name ?? text, scuTotal, pickupId, rawPickup, destinationId, rawDestination }
  })

  return { title, reward, maxBoxSize, objectives, uncertain }
}

/** Multiset key of an objective set; null when any objective is incomplete (never matched on a guess). */
function objectiveKey(objectives: { commodity: string | null; destination: string | null; scuTotal: number | null }[]): string | null {
  if (objectives.length === 0) return null
  const parts: string[] = []
  for (const o of objectives) {
    if (!o.commodity || !o.destination || o.scuTotal === null) return null
    parts.push(`${o.commodity.toLowerCase()}|${o.destination}|${o.scuTotal}`)
  }
  return parts.sort().join('\n')
}

/**
 * The active contract a read belongs to: the one with the same normalized title, else the one whose
 * objectives are the same multiset of (commodity, destination, SCU). More than one candidate at a
 * step, or none, gives null.
 */
export function matchReadToContract(fields: ReadFields, state: AppState): string | null {
  const active = Object.values(state.contracts).filter((c) => c.status === 'active')

  const title = fields.title === null ? '' : normalize(fields.title)
  if (title) {
    const byTitle = active.filter((c) => normalize(c.title) === title)
    if (byTitle.length > 0) return byTitle.length === 1 ? byTitle[0]!.id : null
  }

  const key = objectiveKey(fields.objectives.map((o) => ({ commodity: o.commodity, destination: o.destinationId, scuTotal: o.scuTotal })))
  if (key === null) return null
  const bySet = active.filter((c) => objectiveKey(c.objectives) === key)
  return bySet.length === 1 ? bySet[0]!.id : null
}
