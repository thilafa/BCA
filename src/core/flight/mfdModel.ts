import type { ControlId, EmoteId, LogFlightState, ShipFrame } from '@shared/telemetry'

/**
 * The MFD layout of the FLIGHT tab (spec 2026-12-20-role-mfd-layout-design.md, after the owner's "BCA Role MFD v2"
 * mockup): roles, their pages, which right key holds which action, and what the console owns. Pure, so it is tested
 * without React.
 */

export const MFD_ROLES = ['pilot', 'systems', 'combat', 'foot'] as const
export type MfdRole = (typeof MFD_ROLES)[number]

export const MFD_PAGES = [
  'flight', 'nav', 'land', 'quantum', 'status',
  'power', 'shields', 'ship', 'fuel',
  'maneuver', 'threat',
  'vitals', 'body', 'outside', 'emotes', 'fstatus'
] as const
export type MfdPage = (typeof MFD_PAGES)[number]

/**
 * The views: on a tablet (landscape) MFD + CONSOLE or the MFD alone; on a phone (portrait) the MFD or the console.
 * Each device keeps its own (spec §3).
 */
export type TabletView = 'mfd+console' | 'mfd'
export type PhoneView = 'mfd' | 'console'
export type MfdView = 'tablet-a' | 'tablet-b' | 'phone-mfd' | 'phone-console'

export const ROLE_NAMES: Record<MfdRole, string> = { pilot: 'PILOT', systems: 'SYSTEMS', combat: 'COMBAT', foot: 'ON FOOT' }

/** L1–L5 of each role. L5 is STATUS in every role, so the warnings are always the same key. */
export const ROLE_PAGES: Record<MfdRole, readonly [MfdPage, MfdPage, MfdPage, MfdPage, MfdPage]> = {
  pilot: ['flight', 'nav', 'land', 'quantum', 'status'],
  systems: ['power', 'shields', 'ship', 'fuel', 'status'],
  combat: ['shields', 'maneuver', 'threat', 'flight', 'status'],
  foot: ['vitals', 'body', 'outside', 'emotes', 'fstatus']
}

export const PAGE_NAMES: Record<MfdPage, string> = {
  flight: 'FLIGHT',
  nav: 'NAV',
  land: 'LAND',
  quantum: 'QUANTUM',
  status: 'STATUS',
  power: 'POWER',
  shields: 'SHIELDS',
  ship: 'SHIP',
  fuel: 'FUEL',
  maneuver: 'MANEUVER',
  threat: 'THREAT',
  vitals: 'VITALS',
  body: 'BODY',
  outside: 'OUTSIDE',
  emotes: 'EMOTES',
  fstatus: 'STATUS'
}

export type RSlot = 'R1' | 'R2' | 'R3' | 'R4' | 'R5'
export const R_SLOTS: readonly RSlot[] = ['R1', 'R2', 'R3', 'R4', 'R5']

/** An R key's action: a control, ACK (master caution), an emote group, or nothing. */
export type RAction = { kind: 'control'; id: ControlId } | { kind: 'ack' } | { kind: 'group'; group: number }

const c = (id: ControlId): RAction => ({ kind: 'control', id })
// each action keeps its slot on every page where it appears (mockup "Key grammar")
const K_IFCS: Partial<Record<RSlot, RAction>> = { R1: c('dcpl'), R2: c('gsafe'), R3: c('prox'), R4: c('esp'), R5: c('mode') }
const K_SHIP: Partial<Record<RSlot, RAction>> = { R1: c('lights'), R2: c('vtol'), R3: c('doors'), R4: c('locks'), R5: c('gear') }
const K_COMMS: Partial<Record<RSlot, RAction>> = { R1: c('atc'), R2: c('dock'), R3: c('hail'), R4: c('ping'), R5: c('engage') }
const K_PWR: Partial<Record<RSlot, RAction>> = { R1: c('shld'), R2: c('thr'), R3: c('wpn'), R4: c('fltready'), R5: c('all') }
const K_SHLD: Partial<Record<RSlot, RAction>> = { R1: c('shld'), R2: c('thr'), R3: c('wpn'), R4: c('ping'), R5: c('all') }
const K_ACK: Partial<Record<RSlot, RAction>> = { R5: { kind: 'ack' } }
const K_GROUPS: Partial<Record<RSlot, RAction>> = {
  R1: { kind: 'group', group: 0 },
  R2: { kind: 'group', group: 1 },
  R3: { kind: 'group', group: 2 },
  R4: { kind: 'group', group: 3 }
}

export const PAGE_KEYS: Record<MfdPage, Partial<Record<RSlot, RAction>>> = {
  flight: K_IFCS,
  nav: K_IFCS,
  land: K_SHIP,
  quantum: K_COMMS,
  status: K_ACK,
  power: K_PWR,
  shields: K_SHLD,
  ship: K_SHIP,
  fuel: {},
  maneuver: K_IFCS,
  threat: { R3: c('hail'), R4: c('ping') },
  vitals: {},
  body: {},
  outside: {},
  emotes: K_GROUPS,
  fstatus: K_ACK
}

/**
 * What the console holds. In MFD + CONSOLE these leave the MFD keys (no duplicates; owner's open question 1, default
 * kept). EJECT and EXIT are on the console only, in every view: no page lists them.
 */
export const CONSOLE_OWNS: ReadonlySet<ControlId> = new Set<ControlId>(['gear', 'vtol', 'doors', 'locks', 'lights', 'mode', 'fltready', 'all', 'shld', 'thr', 'wpn'])

/** The emote groups: R1–R4 on EMOTES open one, then R1–R5 send its emotes. */
export const EMOTE_GROUPS: readonly { name: string; key: string; emotes: readonly EmoteId[] }[] = [
  { name: 'GREETINGS', key: 'GREET', emotes: ['wave', 'greet', 'salute', 'bow', 'whistle'] },
  { name: 'SIGNALS', key: 'SIGNAL', emotes: ['agree', 'disagree', 'come', 'wait', 'point'] },
  { name: 'REACTIONS', key: 'REACT', emotes: ['cheer', 'clap', 'laugh', 'cry', 'gasp'] },
  { name: 'FUN', key: 'FUN', emotes: ['dance', 'flex', 'sit', 'sleep', 'taunt'] }
]

export const consolePresent = (view: MfdView): boolean => view === 'tablet-a'

/**
 * The right keys of a page as drawn: on EMOTES with a group open, its five emotes; otherwise the page's map, minus
 * what the console beside it owns in MFD + CONSOLE.
 */
export function rightKeys(page: MfdPage, view: MfdView, openGroup: number | null): Partial<Record<RSlot, RAction>> {
  if (page === 'emotes' && openGroup !== null) {
    const g = EMOTE_GROUPS[openGroup]
    if (g) return Object.fromEntries(g.emotes.map((id, i) => [R_SLOTS[i], c(id)])) as Partial<Record<RSlot, RAction>>
  }
  const keys = { ...PAGE_KEYS[page] }
  if (consolePresent(view)) {
    for (const slot of R_SLOTS) {
      const a = keys[slot]
      if (a?.kind === 'control' && CONSOLE_OWNS.has(a.id)) delete keys[slot]
    }
  }
  return keys
}

/** Every control any MFD key can send in `view` (EJECT and EXIT never). */
export function mfdControls(view: MfdView): Set<ControlId> {
  const out = new Set<ControlId>()
  for (const page of MFD_PAGES) {
    const groups = page === 'emotes' ? [null, 0, 1, 2, 3] : [null]
    for (const g of groups) for (const a of Object.values(rightKeys(page, view, g))) if (a?.kind === 'control') out.add(a.id)
  }
  return out
}

/**
 * The game will not spool quantum in SCM: a destination is set (or the drive reports aligning) while the master
 * mode is SCM and no jump is under way. The MFD then says so and lights MODE (the rotary's NAV side on the console);
 * BCA never switches the mode itself, the user presses (owner, CIG licence).
 */
export function quantumNeedsNav(ship: ShipFrame | null, log: LogFlightState): boolean {
  if (!ship || ship.masterMode !== 'scm') return false
  const q = ship.quantum
  if (q && (q.state === 'traveling' || q.state === 'cooldown')) return false
  return q?.state === 'aligning' || (q?.destination ?? log.quantum.destination) !== null
}

/** Master caution: the warning that lit it and its level, or none. */
export interface Caution {
  level: 'minor' | 'major'
  label: string
  /** the warnings lit when it was raised (a new one raises it again) */
  key: string
}

/**
 * The master caution's step on a new set of lit warnings: a newly lit warning raises it (major wins); an
 * acknowledged set stays quiet until another warning lights. `acked` is the key of the set last acknowledged.
 */
export function cautionFor(lit: readonly { id: string; label: string; level: 'minor' | 'major' }[], acked: string | null): Caution | null {
  if (lit.length === 0) return null
  const key = lit.map((w) => w.id).sort().join(',')
  if (acked !== null) {
    const ackedSet = new Set(acked.split(','))
    if (lit.every((w) => ackedSet.has(w.id))) return null
  }
  const major = lit.find((w) => w.level === 'major')
  const top = major ?? lit[0]
  return { level: major ? 'major' : 'minor', label: top.label, key }
}

/**
 * The role after the context changes: leaving the seat shows ON FOOT; sitting down returns to the last ship role the
 * device used (PILOT if it never had one).
 */
export function roleOnContext(context: 'ship' | 'foot', lastShipRole: MfdRole | null): MfdRole {
  if (context === 'foot') return 'foot'
  return lastShipRole !== null && lastShipRole !== 'foot' ? lastShipRole : 'pilot'
}

export const isMfdRole = (v: unknown): v is MfdRole => typeof v === 'string' && (MFD_ROLES as readonly string[]).includes(v)
