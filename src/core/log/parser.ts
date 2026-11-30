// Adapted from SuperCargo (MIT) — src/main/logParser.ts
import { cleanTitle, hasBlueprintMarker, isHaulingContract, parseContractTitle } from './title'

export type CompletionType = 'Complete' | 'Abandon' | 'Fail' | 'Disconnect'

export interface MarkerPoint {
  /** the N in pickup_<uuid>_N */
  index: number
  x: number
  y: number
  z: number
}

export interface ContractAcceptedEvent {
  missionId: string
  title: string
  generator: string
  contractName: string
  rank: string
  haulType: string
  pickup: string
  acceptedAt: string
  blueprint: boolean
  markerDropoffs?: MarkerPoint[]
  markerPickups?: MarkerPoint[]
}

export interface ObjectiveEvent {
  missionId: string
  scuAmount: number
  commodity: string
  destination: string
  /** the N of the notification's `ObjectiveId: [dropoff_<id>_N]`: the index the game's completions use for this objective */
  logIndex?: number
}

/**
 * An `<ObjectiveUpserted>` line in state COMPLETED: the game reports a pickup or drop-off of a contract done.
 * It carries no SCU. `index` is the N of `pickup_<id>_N` / `dropoff_<id>_N` (see core/log/stopConfirm).
 */
export interface ObjectiveCompletedEvent {
  missionId: string
  side: 'pickup' | 'dropoff'
  index: number
  at: string
}

/**
 * Where the player is: a `<RequestLocationInventory>` code (opening a station's inventory or terminal, see
 * data/reference/location-codes.json) or a `<Calculate Route>` projected start name (often a system or planet).
 */
export type LocationEvent = { source: 'inventory'; code: string; at: string } | { source: 'route'; name: string; at: string }

export interface ContractEndedEvent {
  missionId: string
  completion: CompletionType
  reason?: string
}

export interface ShareEvent {
  missionId: string
  /** shared = it was shared TO you; joined/left = someone came/went on yours */
  kind: 'shared' | 'joined' | 'left'
  /** owner id (shared) or the other player's id (joined/left) */
  actorId: string
}

/** Used when a line has no timestamp and none has been seen yet. */
export const EPOCH = '1970-01-01T00:00:00.000Z'

const PATTERN_TIMESTAMP = /^<([0-9T:\-.Z]+)>/
const PATTERN_MARKER =
  /CreateMarker.*missionId \[([^\]]+)\].*generator name \[([^\]]+)\].*contract \[([^\]]+)\]/
const PATTERN_MARKER_DEF_ID = /contractDefinitionId\[([^\]]+)\]/
const PATTERN_MARKER_OBJ = /objectiveId \[(dropoff|pickup)_[0-9a-f-]+_(\d+)\]/i
const PATTERN_MARKER_POS = /position \[x:\s*(-?[\d.]+),\s*y:\s*(-?[\d.]+),\s*z:\s*(-?[\d.]+)\]/
const PATTERN_ACCEPTED =
  /Added notification "Contract Accepted:\s*(.*?)"\s*\[[^\]]*\].*?MissionId: \[([^\]]+)\]/
const PATTERN_OBJECTIVE =
  /Added notification "New Objective: Deliver\s+\d+\/(\d+)\s+SCU of\s+(.+?)\s+to\s+(.+?)[:."].*?MissionId: \[([^\]]+)\]/
const PATTERN_END_MISSION =
  /<EndMission>.*MissionId\[([^\]]+)\].*CompletionType\[(\w+)\](?:.*?Reason\[([^\]]+)\])?/
// the completion notice carries the real id; the Awarded line right after it has an all-zero id
const PATTERN_COMPLETE =
  /Added notification "Contract Complete:\s*.*?"\s*\[[^\]]*\].*?MissionId: \[([^\]]+)\]/
const PATTERN_AWARD = /Added notification "Awarded\s+([\d,]+)\s+aUEC/
// the notification names the objective it creates; a hauling one is always `dropoff_<id>_N`
const PATTERN_OBJECTIVE_INDEX = /ObjectiveId: \[dropoff_[0-9a-f-]+_(\d+)\]/
// the objective uuid is not the mission id: the mission comes from `mission_id`
const PATTERN_OBJECTIVE_COMPLETED =
  /<ObjectiveUpserted>.*?mission_id ([0-9a-f-]+) - objective_id (pickup|dropoff)_[0-9a-f-]+_(\d+) - state MISSION_OBJECTIVE_STATE_COMPLETED\b/
// the line also names the player: only the location code is taken
const PATTERN_INVENTORY_LOCATION = /<RequestLocationInventory>.*?requested inventory for Location\[([^\]]+)\]/
const PATTERN_ROUTE_START = /<Calculate Route>.*?Projected Start Location is (.+?) for route to /
const PATTERN_IDENTITY = /<AccountLoginCharacterStatus_Character>.*?\bgeid (\d+)\b.*?\bname (\S+)/
const PATTERN_SHARED = /<MissionShared>.*ownerId\[([^\]]+)\].*missionId\[([^\]]+)\]/
const PATTERN_JOINED = /<PlayerJoined>.*mission_id\s+([0-9a-f-]+)\s+-\s+player_id\s+(\d+)/
const PATTERN_LEFT = /<PlayerLeft>.*mission_id\s+([0-9a-f-]+)\s+-\s+player_id\s+(\d+)/
// Only the notification form and EndMission; the UI echoes the same text on other lines. Objectives
// other than "Deliver" (combat, travel, ...) belong to non-hauling contracts and are not warnings. A
// "Deliver" objective that is not `Deliver N/M SCU of ...` (e.g. "Deliver Data Drive") is a warning only
// when its MissionId is a tracked hauling contract, or when it carries no MissionId (linesToCommands).
const PATTERN_CONTRACT_EVENT =
  /Added notification "(?:Contract Accepted|New Objective: Deliver|Contract Complete)|<EndMission>/
const PATTERN_DELIVER_OBJECTIVE_NOTICE = /Added notification "New Objective: Deliver/
const PATTERN_NOTICE_MISSION_ID = /MissionId: \[([^\]]+)\]/

export type ParsedLine =
  | { kind: 'identity'; geid: string; handle: string }
  | { kind: 'marker'; missionId: string; generator: string; contractName: string; defId?: string }
  | { kind: 'accepted'; event: ContractAcceptedEvent; isHauling: boolean }
  | { kind: 'objective'; event: ObjectiveEvent }
  | { kind: 'ended'; event: ContractEndedEvent }
  | { kind: 'completeNotice'; missionId: string }
  | { kind: 'awarded'; amount: number }
  | { kind: 'share'; event: ShareEvent }
  | { kind: 'objectiveCompleted'; event: ObjectiveCompletedEvent }
  | { kind: 'location'; event: LocationEvent }
  | null

/** Kept to backfill generator and title when the accept notification arrives. */
export interface MarkerEntry {
  generator: string
  contractName: string
  defId?: string
  /** one CreateMarker line per objective, so these accumulate across lines */
  dropoffs: MarkerPoint[]
  pickups: MarkerPoint[]
}

const byIndex = (marks?: MarkerPoint[]): MarkerPoint[] | undefined =>
  marks?.length ? [...marks].sort((a, b) => a.index - b.index) : undefined

export function parseTimestamp(line: string): string | null {
  const match = PATTERN_TIMESTAMP.exec(line)
  return match ? match[1] : null
}

/** True for lines that look like a contract event, whether or not `parseLine` understands them. */
export function looksLikeContractEvent(line: string): boolean {
  return PATTERN_CONTRACT_EVENT.test(line)
}

/**
 * For a "New Objective: Deliver" notification: the MissionId it names, or null when it names none.
 * Undefined for any other line.
 */
export function deliverObjectiveMissionId(line: string): string | null | undefined {
  if (!PATTERN_DELIVER_OBJECTIVE_NOTICE.test(line)) return undefined
  return PATTERN_NOTICE_MISSION_ID.exec(line)?.[1] ?? null
}

/** The owner's character on a login line: their geid and handle. */
export function parseIdentity(line: string): { geid: string; handle: string } | null {
  const match = PATTERN_IDENTITY.exec(line)
  return match ? { geid: match[1], handle: match[2] } : null
}

/** Parses one log line. Mutates `markers`. `fallbackAt` stands in for a missing timestamp. */
export function parseLine(line: string, markers: Map<string, MarkerEntry>, fallbackAt: string = EPOCH): ParsedLine {
  let match: RegExpExecArray | null

  const identity = parseIdentity(line)
  if (identity) return { kind: 'identity', ...identity }

  if ((match = PATTERN_MARKER.exec(line))) {
    const [, missionId, generator, contractName] = match
    const defMatch = PATTERN_MARKER_DEF_ID.exec(line)
    const defId = defMatch ? defMatch[1] : undefined
    let entry = markers.get(missionId)
    if (!entry) {
      entry = { generator, contractName, defId, dropoffs: [], pickups: [] }
      markers.set(missionId, entry)
    }
    const objMatch = PATTERN_MARKER_OBJ.exec(line)
    const posMatch = PATTERN_MARKER_POS.exec(line)
    if (objMatch && posMatch) {
      const index = parseInt(objMatch[2], 10)
      const slots = objMatch[1].toLowerCase() === 'pickup' ? entry.pickups : entry.dropoffs
      if (!slots.some((d) => d.index === index)) {
        slots.push({ index, x: parseFloat(posMatch[1]), y: parseFloat(posMatch[2]), z: parseFloat(posMatch[3]) })
      }
    }
    return { kind: 'marker', missionId, generator, contractName, defId }
  }

  if ((match = PATTERN_ACCEPTED.exec(line))) {
    const [, rawTitle, missionId] = match
    const marker = markers.get(missionId)
    const generator = marker?.generator ?? ''
    const { rank, haulType, pickup } = parseContractTitle(rawTitle)
    const event: ContractAcceptedEvent = {
      missionId,
      title: cleanTitle(rawTitle),
      generator,
      contractName: marker?.contractName ?? '',
      rank,
      haulType,
      pickup,
      acceptedAt: parseTimestamp(line) ?? fallbackAt,
      blueprint: hasBlueprintMarker(rawTitle),
      markerDropoffs: byIndex(marker?.dropoffs),
      markerPickups: byIndex(marker?.pickups)
    }
    return { kind: 'accepted', event, isHauling: isHaulingContract(generator, event.contractName, rawTitle) }
  }

  if ((match = PATTERN_OBJECTIVE.exec(line))) {
    const [, scu, commodity, destination, missionId] = match
    const index = PATTERN_OBJECTIVE_INDEX.exec(line)
    return {
      kind: 'objective',
      event: {
        missionId,
        scuAmount: parseInt(scu, 10),
        commodity: commodity.trim(),
        destination: destination.trim(),
        ...(index && { logIndex: parseInt(index[1], 10) })
      }
    }
  }

  if ((match = PATTERN_END_MISSION.exec(line))) {
    const [, missionId, completion, reason] = match
    return { kind: 'ended', event: { missionId, completion: completion as CompletionType, reason } }
  }

  if ((match = PATTERN_COMPLETE.exec(line))) {
    return { kind: 'completeNotice', missionId: match[1] }
  }

  if ((match = PATTERN_AWARD.exec(line))) {
    return { kind: 'awarded', amount: parseInt(match[1].replace(/,/g, ''), 10) }
  }

  if ((match = PATTERN_SHARED.exec(line))) {
    return { kind: 'share', event: { missionId: match[2], kind: 'shared', actorId: match[1] } }
  }
  if ((match = PATTERN_JOINED.exec(line))) {
    return { kind: 'share', event: { missionId: match[1], kind: 'joined', actorId: match[2] } }
  }
  if ((match = PATTERN_LEFT.exec(line))) {
    return { kind: 'share', event: { missionId: match[1], kind: 'left', actorId: match[2] } }
  }

  if ((match = PATTERN_OBJECTIVE_COMPLETED.exec(line))) {
    const side = match[2] === 'pickup' ? 'pickup' : 'dropoff'
    return { kind: 'objectiveCompleted', event: { missionId: match[1], side, index: parseInt(match[3], 10), at: parseTimestamp(line) ?? fallbackAt } }
  }
  if ((match = PATTERN_INVENTORY_LOCATION.exec(line))) {
    return { kind: 'location', event: { source: 'inventory', code: match[1].trim(), at: parseTimestamp(line) ?? fallbackAt } }
  }
  if ((match = PATTERN_ROUTE_START.exec(line))) {
    return { kind: 'location', event: { source: 'route', name: match[1].trim(), at: parseTimestamp(line) ?? fallbackAt } }
  }

  return null
}
