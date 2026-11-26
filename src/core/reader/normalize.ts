import { matchLocation, normalize } from '../data/match'
import type { ReferenceData, Ship } from '../data/reference'
import { BOX_SIZES, type AppState, type Contract } from '../model/types'
import { allowedBoxSizes } from '../plan/boxes'
import type { RawRead, ReadFields, ReadPickup } from './types'

const MIN_CONFIDENCE = 0.8

/** a currency sign (¤, $, …) or the game's currency name, before or after the amount */
const CURRENCY = String.raw`(?:\p{Sc}|a?uec)`
const CURRENCY_AROUND = new RegExp(String.raw`^${CURRENCY}?\s*(.*?)\s*${CURRENCY}?$`, 'iu')
/** whole numbers, grouped in thousands by one separator used throughout */
const GROUPED = /^\d{1,3}(?:,\d{3})+$|^\d{1,3}(?:\.\d{3})+$|^\d{1,3}(?: \d{3})+$|^\d+$/

/**
 * "¤ 325,250", "aUEC 184,250", "184 250" (NBSP or thin space), "325.250" -> the whole number. A decimal or
 * mixed separators ("1,250.50"), a suffix like "1.2M" or any other text is not guessed: null.
 */
function parseReward(text: string | null): number | null {
  // \s includes NBSP, figure, thin and narrow no-break spaces, which games and models use as group separators
  const spaced = (text ?? '').replace(/\s/g, ' ').trim()
  const amount = CURRENCY_AROUND.exec(spaced)?.[1] ?? ''
  if (!GROUPED.test(amount)) return null
  const n = Number(amount.replace(/[,. ]/g, ''))
  return n > 0 ? n : null
}

/** "0/64" -> 64 (the total); "64 SCU" -> 64. */
function parseScu(text: string | null): number | null {
  const m = /^\s*(?:\d+\s*\/\s*)?(\d+)\s*(?:scu)?\s*$/i.exec(text ?? '')
  const n = m ? Number(m[1]) : 0
  return n > 0 ? n : null
}

/** "16", "16 SCU", "16 SCU or smaller", "16 SCU in size or smaller", "Up to 16 SCU" -> 16, if the ship takes that box. */
function parseMaxBox(text: string | null, ship: Ship | null): number | null {
  const m = /^\s*(?:up\s+to\s+)?(\d+)\s*(?:scu)?(?:\s+(?:in\s+size\s+)?or\s+smaller)?\s*$/i.exec(text ?? '')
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

    // the pickup list; the single pickup is only a fallback for a read that lists none. Entries with neither
    // location nor amount are dropped, and the paths of the others count from 0 in what is kept.
    const pickups: ReadPickup[] = []
    for (const [j, rp] of (o.pickups ?? []).entries()) {
      const rawLocation = clean(rp.location)
      const rawAmount = clean(rp.scu)
      if (rawLocation === null && rawAmount === null) continue
      const at = `${p}.pickups.${pickups.length}`
      const locationId = rawLocation === null ? null : (matchLocation(rawLocation, ref.locations)?.id ?? null)
      // a pickup place nothing matched is flagged; no place at all (only an amount) is the missing field of the list
      flag(`${at}.location`, `${p}.pickups.${j}.location`, locationId !== null)
      // an amount is usually not shown: absent is expected, an unreadable or unconfident one is not
      const scu = parseScu(rawAmount)
      if (rawAmount !== null) flag(`${at}.scu`, `${p}.pickups.${j}.scu`, scu !== null)
      pickups.push({ locationId, rawLocation, scu })
    }
    if (pickups.length === 0) {
      const rawLocation = clean(o.pickup)
      if (rawLocation !== null) {
        const locationId = matchLocation(rawLocation, ref.locations)?.id ?? null
        flag(`${p}.pickup`, `${p}.pickup`, locationId !== null)
        pickups.push({ locationId, rawLocation, scu: null })
      }
    }
    const sole = pickups.length === 1 ? pickups[0]! : null

    const rawDestination = clean(o.destination)
    const destinationId = rawDestination === null ? null : (matchLocation(rawDestination, ref.locations)?.id ?? null)
    flag(`${p}.destination`, `${p}.destination`, destinationId !== null)

    return { commodity: known?.name ?? text, scuTotal, pickupId: sole?.locationId ?? null, rawPickup: sole?.rawLocation ?? null, pickups, destinationId, rawDestination }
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

type ReadObjective = ReadFields['objectives'][number]
type ContractObjective = Contract['objectives'][number]

/**
 * A read row agrees with a contract objective when each field the row knows equals the objective's. A commodity
 * the reference data did not recognize (kept as raw text) is flagged uncertain.
 * A contract objective the log left without a destination is not contradicted by a read one.
 * A read pickup list contradicts only through a confident location the objective's pickups lack, and only
 * when every one of them has a known location (a leg without one could be that place).
 */
function agrees(r: ReadObjective, index: number, uncertain: readonly string[], o: ContractObjective): boolean {
  // a field flagged uncertain (unrecognized, misread or unconfident) counts as unknown and never blocks a match
  const known = (field: string): boolean => !uncertain.includes(`objectives.${index}.${field}`)
  return (
    (r.commodity === null || !known('commodity') || r.commodity.toLowerCase() === o.commodity.toLowerCase()) &&
    (r.destinationId === null || !known('destination') || o.destination === null || r.destinationId === o.destination) &&
    (r.scuTotal === null || !known('scuTotal') || r.scuTotal === o.scuTotal) &&
    (o.pickups.some((l) => l.location === null) ||
      (r.pickups ?? []).every((p, j) => p.locationId === null || !known(`pickups.${j}.location`) || o.pickups.some((l) => l.location === p.locationId)))
  )
}

const isBlank = (r: ReadObjective): boolean => r.commodity === null && r.destinationId === null && r.scuTotal === null

/**
 * The read does not contradict the contract: every non-blank read row agrees with a different contract
 * objective (one to one), and the contract may have more objectives than the read (OCR can miss or blank a row).
 * No read rows, or a contract the log gave no objectives, contradict nothing.
 */
function compatible(fields: ReadFields, contract: Contract): boolean {
  const rows = fields.objectives.flatMap((r, i) => (isBlank(r) ? [] : [{ r, i }]))
  if (rows.length === 0 || contract.objectives.length === 0) return true
  const taken = new Set<number>()
  const place = (k: number): boolean => {
    if (k === rows.length) return true
    const { r, i } = rows[k]!
    for (const [j, o] of contract.objectives.entries()) {
      if (taken.has(j) || !agrees(r, i, fields.uncertain, o)) continue
      taken.add(j)
      if (place(k + 1)) return true
      taken.delete(j)
    }
    return false
  }
  return place(0)
}

const readKey = (fields: ReadFields): string | null =>
  objectiveKey(fields.objectives.map((o) => ({ commodity: o.commodity, destination: o.destinationId, scuTotal: o.scuTotal })))

/**
 * The active contracts a read may belong to, matched against the state as it is now (call it again when the
 * state changes):
 * - a contract with the same normalized title that the read's rows all fit into (see compatible); several such are
 *   narrowed to the one with exactly the read's (commodity, destination, SCU) multiset, if there is one;
 * - when no active contract has the read's title (or there is no title), the contracts whose objectives are
 *   exactly the read's multiset.
 * One id is a match; none is a new contract; several are for the owner to choose from.
 */
export function matchReadCandidates(fields: ReadFields, state: AppState): string[] {
  const active = Object.values(state.contracts).filter((c) => c.status === 'active')
  const key = readKey(fields)
  const sameSet = (c: Contract): boolean => key !== null && objectiveKey(c.objectives) === key

  const title = fields.title === null ? '' : normalize(fields.title)
  const byTitle = title ? active.filter((c) => normalize(c.title) === title) : []
  if (byTitle.length > 0) {
    const fitting = byTitle.filter((c) => compatible(fields, c))
    const exact = fitting.filter(sameSet)
    return (fitting.length > 1 && exact.length === 1 ? exact : fitting).map((c) => c.id)
  }
  return active.filter(sameSet).map((c) => c.id)
}

/** The one active contract a read belongs to, or null (a new contract, or a choice for the owner); see matchReadCandidates. */
export function matchReadToContract(fields: ReadFields, state: AppState): string | null {
  const candidates = matchReadCandidates(fields, state)
  return candidates.length === 1 ? candidates[0]! : null
}
