import { matchLocation, normalize } from '../data/match'
import { titleKey } from './titleKey'
import type { ReferenceData, Ship } from '../data/reference'
import { BOX_SIZES, type AppState, type Contract } from '../model/types'
import { allowedBoxSizes } from '../plan/boxes'
import { GAME_PLACEHOLDER, type RawRead, type ReadFields, type ReadPickup } from './types'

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

/**
 * "16", "16 SCU", "16 SCU or smaller", "16 SCU in size or smaller", "Up to 16 SCU" -> 16, if the ship takes that
 * box. Brackets and punctuation around it, as quoted from the details prose ("(16 SCU or smaller)."), are ignored.
 */
function parseMaxBox(text: string | null, ship: Ship | null): number | null {
  const m = /^\s*\(?\s*(?:up\s+to\s+)?(\d+)\s*(?:scu)?(?:\s+(?:in\s+size\s+)?or\s+smaller)?\s*[).,;:]*\s*$/i.exec(text ?? '')
  if (!m) return null
  const n = Number(m[1])
  return (BOX_SIZES as readonly number[]).includes(n) && allowedBoxSizes(ship).includes(n) ? n : null
}

const clean = (s: string | null): string | null => s?.trim() || null

/** The game's placeholder for a destination it failed to name ("DestinationAddress", "Destinationname"). */
const PLACEHOLDER = /\bdestination\s*\d*\s*(?:address|name)\b/i
const isPlaceholder = (text: string): boolean => /^destination ?[0-9]* ?(?:address|name)$/.test(normalize(text))
/** The whole text is the game's destination placeholder ("DestinationAddress.", "Destinationname"): no place is named. */
export const isDestinationPlaceholder = (text: string | null | undefined): boolean => text != null && isPlaceholder(text)

/**
 * The game's placeholder for a place it failed to name ("location.", "Locationname", "LocationAddress", and the
 * numbered "Location1name", "Location2Address"): the whole text, any case.
 */
const LOCATION_PLACEHOLDER = /^location(?: ?\d* ?(?:name|address))?$/
export const isLocationPlaceholder = (text: string | null): boolean => text !== null && LOCATION_PLACEHOLDER.test(normalize(text))
/** What the game's location placeholder stands for, per the owner: the Nyx gateway in Pyro. */
export const PLACEHOLDER_LOCATION = 'Nyx Gateway (Pyro)'
/** The note shown beside a place read from the game's location placeholder. */
export const PLACEHOLDER_ASSUMED_NOTE = '≈ NYX GATEWAY (GAME TEXT PLACEHOLDER)'

/** The banner note of a read whose title or destination is the game's placeholder. */
export const DESTINATION_NOT_NAMED = 'GAME DID NOT NAME THE DESTINATION'

/** The banner note of a read that found contract fields but no objective, whichever engine read it. */
export const NO_OBJECTIVE_RECOGNIZED = 'NO OBJECTIVE RECOGNIZED — CHECK THE READ'

/**
 * Remarks for the owner's banner about what the read shows: no objective although other fields were read, and
 * the game's own placeholders. A read with nothing at all gets none (the banner says nothing was recognized).
 */
export function readNotes(fields: ReadFields): string[] {
  const notes: string[] = []
  const anything = fields.title !== null || fields.reward !== null || fields.maxBoxSize !== null
  if (fields.objectives.length === 0 && anything) notes.push(NO_OBJECTIVE_RECOGNIZED)
  const inTitle = fields.title !== null && PLACEHOLDER.test(fields.title)
  if (inTitle || fields.objectives.some((o) => o.rawDestination !== null && isPlaceholder(o.rawDestination))) notes.push(DESTINATION_NOT_NAMED)
  return notes
}

/**
 * Every place of the read through the strict matcher. A name several locations share ("Stanton Gateway" is in
 * Nyx and in Pyro) takes the system of the read's other matched places when they are all in one system, as a
 * guess (`guessed`, shown amber); it stays unmatched otherwise. A placeholder is never matched; the game's location
 * placeholder of a pickup is where the owner is (`here`, a known location id); a destination's, or a pickup's when
 * `here` is unknown, is the Nyx Gateway (Pyro) stand-in as below. Cargo is not delivered where it is picked up.
 */
function placeMatcher(raw: RawRead, ref: ReferenceData, here: string | null): (text: string, pickup?: boolean) => { id: string | null; guessed: boolean; assumed?: boolean } {
  const texts = raw.objectives
    .flatMap((o) => [o.destination, o.pickup, ...(o.pickups ?? []).map((p) => p.location)])
    .flatMap((t) => (t === null || t.trim() === '' || isPlaceholder(t) || isLocationPlaceholder(t) ? [] : [t.trim()]))
  const systems = new Set(
    texts.flatMap((t) => {
      const id = matchLocation(t, ref.locations)?.id
      const system = id === undefined ? null : (ref.locationById.get(id)?.system ?? null)
      return system === null ? [] : [system]
    })
  )
  const system = systems.size === 1 ? [...systems][0]! : null
  // a pickup's location placeholder is where the owner is when the read is taken (a known location): a certain place,
  // said nowhere; never a destination's
  const resolved = here !== null && ref.locationById.has(here) ? here : null
  // otherwise it stands for the Nyx Gateway (Pyro) in a Pyro contract, or one whose system is unknown
  const standIn = systems.size === 0 || (systems.size === 1 && systems.has('pyro')) ? (ref.locations.find((l) => l.name === PLACEHOLDER_LOCATION)?.id ?? null) : null
  return (text, pickup = false) => {
    if (isPlaceholder(text)) return { id: null, guessed: false }
    if (isLocationPlaceholder(text) && pickup && resolved !== null) return { id: resolved, guessed: false }
    if (isLocationPlaceholder(text)) return standIn === null ? { id: null, guessed: false } : { id: standIn, guessed: false, assumed: true }
    const read = matchLocation(text, ref.locations)?.id ?? null
    if (read !== null || system === null) return { id: read, guessed: false }
    const hinted = matchLocation(text, ref.locations, { system })?.id ?? null
    return { id: hinted, guessed: hinted !== null }
  }
}

/** `here`: the location id where the owner is when the read is taken, or null when unknown */
export function normalizeRead(raw: RawRead, ref: ReferenceData, ship: Ship | null, here: string | null = null): ReadFields {
  const locate = placeMatcher(raw, ref, here)
  const uncertain: string[] = []
  // a field is uncertain when its value could not be established or the engine was not confident
  const flag = (path: string, confidenceKey: string, ok: boolean): void => {
    if (!ok || (raw.confidence[confidenceKey] ?? 0) < MIN_CONFIDENCE) uncertain.push(path)
  }
  /**
   * The place's name part (the text before the first " above "; the rest is only a reference, which the game may cut)
   * is the matched location's name in full.
   */
  const certainName = (text: string, id: string | null): boolean => {
    const name = id === null ? undefined : ref.locationById.get(id)?.name
    return name !== undefined && text.split(/\s+above\s+/i)[0]!.trim().toLowerCase() === name.trim().toLowerCase()
  }
  // a place nothing matched (or only guessed) is uncertain; a name read in full is certain whatever the engine's
  // confidence; otherwise the confidence decides
  // the placeholder resolved to where the owner is is certain too; a stand-in assumed for it never takes either shortcut
  const flagPlace = (path: string, confidenceKey: string, text: string, place: { id: string | null; guessed: boolean; assumed?: boolean } | null): void => {
    const matched = place !== null && place.id !== null && !place.guessed
    if (matched && !place.assumed && (isLocationPlaceholder(text) || certainName(text, place.id))) return
    flag(path, confidenceKey, matched)
  }

  const title = clean(raw.title)
  flag('title', 'title', title !== null)

  const reward = parseReward(raw.reward)
  flag('reward', 'reward', reward !== null)

  // the contract screen often does not show it (it is further down the details): absent is expected, an unreadable
  // or unconfident one is not
  const maxBoxSize = parseMaxBox(raw.maxBoxSize, ship)
  if (clean(raw.maxBoxSize) !== null) flag('maxBoxSize', 'maxBoxSize', maxBoxSize !== null)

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
      const place = rawLocation === null ? null : locate(rawLocation, true)
      const locationId = place?.id ?? null
      // a pickup place nothing matched (or only guessed) is flagged; no place at all (only an amount) is the
      // missing field of the list
      flagPlace(`${at}.location`, `${p}.pickups.${j}.location`, rawLocation ?? '', place)
      // an amount is usually not shown: absent is expected, an unreadable or unconfident one is not
      const scu = parseScu(rawAmount)
      if (rawAmount !== null) flag(`${at}.scu`, `${p}.pickups.${j}.scu`, scu !== null)
      pickups.push({ locationId, rawLocation, scu, ...(place?.assumed && { assumed: GAME_PLACEHOLDER }) })
    }
    if (pickups.length === 0) {
      const rawLocation = clean(o.pickup)
      if (rawLocation !== null) {
        const place = locate(rawLocation, true)
        const { id: locationId, assumed } = place
        flagPlace(`${p}.pickup`, `${p}.pickup`, rawLocation, place)
        pickups.push({ locationId, rawLocation, scu: null, ...(assumed && { assumed: GAME_PLACEHOLDER }) })
      }
    }
    const sole = pickups.length === 1 ? pickups[0]! : null

    const rawDestination = clean(o.destination)
    const destination = rawDestination === null ? null : locate(rawDestination)
    const destinationId = destination?.id ?? null
    flagPlace(`${p}.destination`, `${p}.destination`, rawDestination ?? '', destination)

    return {
      commodity: known?.name ?? text,
      scuTotal,
      pickupId: sole?.locationId ?? null,
      rawPickup: sole?.rawLocation ?? null,
      pickups,
      destinationId,
      rawDestination,
      ...(destination?.assumed && { destinationAssumed: GAME_PLACEHOLDER })
    }
  })

  // every contract has an objective: a read without one is incomplete
  if (objectives.length === 0) uncertain.push('objectives')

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
 * Pickups never decide a match: a misread place must not make a duplicate contract (Quick Fix shows the difference).
 */
function agrees(r: ReadObjective, index: number, uncertain: readonly string[], o: ContractObjective): boolean {
  // a field flagged uncertain (unrecognized, misread or unconfident) counts as unknown and never blocks a match
  const known = (field: string): boolean => !uncertain.includes(`objectives.${index}.${field}`)
  return (
    (r.commodity === null || !known('commodity') || r.commodity.toLowerCase() === o.commodity.toLowerCase()) &&
    (r.destinationId === null || !known('destination') || r.destinationAssumed !== undefined || o.destination === null || r.destinationId === o.destination) &&
    (r.scuTotal === null || !known('scuTotal') || r.scuTotal === o.scuTotal)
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

/** an assumed destination (the game's placeholder) is never matched on */
const readKey = (fields: ReadFields): string | null =>
  objectiveKey(fields.objectives.map((o) => ({ commodity: o.commodity, destination: o.destinationAssumed ? null : o.destinationId, scuTotal: o.scuTotal })))

/**
 * The contracts of the current run (archived ones are gone from the state) with the read's title (its rank suffix
 * aside) that have ended, whatever their objectives: a read never duplicates them (owner rule, 2026-11-30).
 * `restorable`: abandoned or failed, the latest ended first; applying the read restores the first one to active.
 * `completed`: never changed by a read (history and earnings).
 */
export function endedContractsWithReadTitle(fields: ReadFields, state: AppState): { restorable: string[]; completed: string[] } {
  const title = fields.title === null ? '' : titleKey(fields.title)
  if (!title) return { restorable: [], completed: [] }
  const same = Object.values(state.contracts).filter((c) => titleKey(c.title) === title)
  const latest = (a: Contract, b: Contract): number => (b.endedAt ?? b.acceptedAt).localeCompare(a.endedAt ?? a.acceptedAt)
  return {
    restorable: same
      .filter((c) => c.status === 'abandoned' || c.status === 'failed')
      .sort(latest)
      .map((c) => c.id),
    completed: same.filter((c) => c.status === 'completed').map((c) => c.id)
  }
}

/**
 * The active contracts a read may belong to, matched against the state as it is now (call it again when the
 * state changes):
 * - a contract with the same normalized title (its rank suffix aside) that the read's rows all fit into (see
 *   compatible); several such are narrowed to the one with exactly the read's (commodity, destination, SCU)
 *   multiset, if there is one. When none of the same-title contracts fits, they all are: a read never duplicates a
 *   contract with its title (owner rule, 2026-11-30), so values that contradict go to the review;
 * - when no contract of the current run has the read's title (or there is no title), the active contracts whose
 *   objectives are exactly the read's multiset; an ended one with the title gets none (the caller restores it or
 *   asks about it, CF-R2 to CF-R5).
 * One id is a match; none is a new contract; several are for the owner to choose from.
 */
export function matchReadCandidates(fields: ReadFields, state: AppState): string[] {
  const active = Object.values(state.contracts).filter((c) => c.status === 'active')
  const key = readKey(fields)
  const sameSet = (c: Contract): boolean => key !== null && objectiveKey(c.objectives) === key

  const title = fields.title === null ? '' : titleKey(fields.title)
  const byTitle = title ? active.filter((c) => titleKey(c.title) === title) : []
  if (byTitle.length > 0) {
    const fitting = byTitle.filter((c) => compatible(fields, c))
    if (fitting.length === 0) return byTitle.map((c) => c.id)
    const exact = fitting.filter(sameSet)
    return (fitting.length > 1 && exact.length === 1 ? exact : fitting).map((c) => c.id)
  }
  // the objective-set fallback is only for a read whose title no contract of this run has (CF-R5): an ended one of the
  // title goes before any active contract of another title (see endedContractsWithReadTitle)
  const ended = endedContractsWithReadTitle(fields, state)
  if (ended.restorable.length > 0 || ended.completed.length > 0) return []
  return active.filter(sameSet).map((c) => c.id)
}

/** The one active contract a read belongs to, or null (a new contract, or a choice for the owner); see matchReadCandidates. */
export function matchReadToContract(fields: ReadFields, state: AppState): string | null {
  const candidates = matchReadCandidates(fields, state)
  return candidates.length === 1 ? candidates[0]! : null
}
