import { actionFor, controlFor, halfTarget, type Control } from '@core/flight/actions'
import { engageReady, keyStates, masterMode } from '@core/flight/hudModel'
import { ACTIONS_OFF, ACTION_GUARDED_LOCAL_ONLY, ACTION_PENDING, ACTION_QUEUE_FULL, ACTION_UNAVAILABLE, ACTION_UNKNOWN, type ActionError, type FlightSound } from '@shared/protocol'
import { CONTROL_IDS, KEY_IDS, type ActionLogEntry, type ControlId, type FlightActions, type HudFrame, type KeyId, type Tri } from '@shared/telemetry'

/** a control stays pending this long without the state telemetry should report */
export const PENDING_MS = 3_000
/** at least this long between two actions sent to the game */
export const SPACING_MS = 250
/** actions waiting for their turn; one more is refused */
export const MAX_WAITING = 4
export const LOG_SIZE = 200
/** a held ping sends its hold time, capped here */
export const PING_HOLD_MAX_MS = 2_000
/** an id that is not a control is logged cut to this length */
const LOG_ID_MAX = 40
/** the trigger's answer when the game took the action */
const OK = 'OK'

type State = Tri | 'nav' | 'scm'
type Timer = ReturnType<typeof setTimeout>

export interface ActionGateDeps {
  /** sends one TriggerGameAction; resolves to the status name without its prefix (`OK`, `RATE_LIMITED`…) or a transport failure */
  trigger(action: string, holdMs: number | null): Promise<string>
  /** ListTriggerableActions: the action names the game offers, or null when it has none (LIVE 4.10) or the call failed */
  listActions(): Promise<string[] | null>
  now(): number
  setTimer(fn: () => void, ms: number): Timer
  clearTimer(timer: Timer): void
  /** what view() returns changed (pending, or the list) */
  onChange(): void
  onSound(sound: FlightSound): void
}

export interface ActionPress {
  id: string
  half?: string
  holdMs?: number
  /** the press came from this PC's window */
  local: boolean
}

export interface ActionGate {
  /** a client's press: null when queued or sent, else why it was refused. Nothing is sent for a refused press */
  press(req: ActionPress, allowed: boolean, frame: HudFrame | null): ActionError | null
  /** the telemetry stream went live: asks the game once for its action list */
  connected(): Promise<void>
  /** the stream dropped: the list is forgotten, queued actions are dropped, pending clears */
  disconnected(): void
  /** the setting was turned off: queued actions are dropped and pending clears; the list is kept */
  cancel(): void
  /** a telemetry frame: pending controls whose expected state arrived leave pending */
  frame(frame: HudFrame | null): void
  view(allowed: boolean): FlightActions
  /** the last LOG_SIZE presses, oldest first */
  log(): ActionLogEntry[]
}

/** One accepted press, from the press until telemetry confirms it, PENDING_MS pass, or the game refuses it. */
interface Pending {
  id: ControlId
  action: string
  holdMs: number | null
  from: ActionLogEntry['from']
  at: string
  /** the state that confirms it, or null when only time ends it */
  expected: State
  timer: Timer | null
  sent: boolean
  /** ENGAGE: the quantum destination the drive was aligned to when it was pressed (checked again before it leaves) */
  destination?: string | null
}

const isKey = (id: ControlId): id is KeyId => (KEY_IDS as readonly string[]).includes(id)

/** The reading behind a control: a key's lamp, the master mode, or null for the controls without one. */
function stateOf(id: ControlId, frame: HudFrame | null): State {
  const ship = frame?.ship ?? null
  if (id === 'mode') return masterMode(ship)
  return isKey(id) ? keyStates(ship)[id] : null
}

/** Every action a control may send: all of them must be in the game's list for it to be available. */
function actionsOf(id: ControlId, control: Control): string[] {
  switch (control.kind) {
    case 'explicit':
      return [control.on, control.off]
    case 'mode':
      return [actionFor(id, 'nav'), actionFor(id, 'scm')].filter((a): a is string => a !== null)
    default:
      return [control.action]
  }
}

/**
 * The halves a press must carry (R22): `on` / `off` on an explicit key and on a toggle with a reading (ESP), `nav` /
 * `scm` on the mode rocker. Null for the one-action controls: requests, and a toggle without a reading (the single
 * request form, ENGAGE); a half sent to them is ignored.
 */
function halvesOf(control: Control, state: State): readonly string[] | null {
  if (control.kind === 'explicit') return ['on', 'off']
  if (control.kind === 'mode') return ['nav', 'scm']
  if (control.kind === 'toggle' && typeof state === 'boolean') return ['on', 'off']
  return null
}

function pingHold(holdMs: unknown): number | null {
  if (typeof holdMs !== 'number' || !Number.isFinite(holdMs) || holdMs <= 0) return null
  return Math.min(Math.round(holdMs), PING_HOLD_MAX_MS)
}

/**
 * The only path from a press to the game (spec §5.6). Main resolves the action from its own table, so a client never
 * names one; one action per control is in flight at a time, actions leave at least SPACING_MS apart (at most
 * MAX_WAITING wait), and nothing is retried or sent once the stream dropped or the setting went off.
 */
export function createActionGate(deps: ActionGateDeps): ActionGate {
  /** the game's action list for this connection; null until it answered, or when it has none */
  let listed: ReadonlySet<string> | null = null
  /** bumped on every connect and disconnect: a list answer for an older connection is dropped */
  let connection = 0
  const pending = new Map<ControlId, Pending>()
  let queue: Pending[] = []
  let drainTimer: Timer | null = null
  let lastSentAt: number | null = null
  const entries: ActionLogEntry[] = []
  /** the newest frame the gate saw (a press or a telemetry frame): a queued ENGAGE is checked against it */
  let latest: HudFrame | null = null

  const stamp = (): string => new Date(deps.now()).toISOString()

  const record = (entry: ActionLogEntry): void => {
    entries.push(entry)
    if (entries.length > LOG_SIZE) entries.splice(0, entries.length - LOG_SIZE)
  }

  const refuse = (id: string, from: ActionLogEntry['from'], error: ActionError, action = ''): ActionError => {
    record({ at: stamp(), id: id.slice(0, LOG_ID_MAX), action, result: error, from })
    return error
  }

  const available = (id: ControlId): boolean => {
    const control = controlFor(id)
    return listed !== null && control !== null && actionsOf(id, control).every((a) => listed!.has(a))
  }

  /** ends a pending press; false when it is no longer the control's current one */
  const release = (p: Pending): boolean => {
    if (pending.get(p.id) !== p) return false
    if (p.timer !== null) deps.clearTimer(p.timer)
    pending.delete(p.id)
    return true
  }

  const unqueue = (p: Pending, result: string): void => {
    queue = queue.filter((q) => q !== p)
    record({ at: p.at, id: p.id, action: p.action, result, from: p.from })
  }

  const send = (p: Pending): void => {
    p.sent = true
    lastSentAt = deps.now()
    const control = controlFor(p.id)
    const answered = (result: string): void => {
      record({ at: p.at, id: p.id, action: p.action, result, from: p.from })
      if (result === OK) {
        // a reply for a press dropped since (cancel, disconnect, a newer press) plays nothing. A press telemetry will
        // confirm (a toggle with a reading: ESP) plays only its confirm, so one press makes one result sound
        const unconfirmed = control?.kind === 'request' || (control?.kind === 'toggle' && p.expected === null)
        if (pending.get(p.id) === p && unconfirmed) deps.onSound('request')
        return
      }
      // refused or failed: the control returns to the reported state; never retried
      if (release(p)) deps.onChange()
    }
    deps.trigger(p.action, p.holdMs).then(answered, () => answered('FAILED'))
  }

  /**
   * A queued ENGAGE leaves only if the drive is still ready for the destination it was pressed for: the game has one
   * toggle, so sent after the jump started (or the drive stopped being ready) it would cancel or misfire (I1).
   */
  const stillReady = (p: Pending): boolean => {
    if (p.id !== 'engage') return true
    const ship = latest?.ship ?? null
    return engageReady(ship) && (ship?.quantum?.destination ?? null) === p.destination
  }

  /** a queued press that may no longer leave: dropped unsent, logged SKIPPED, pending cleared */
  const skip = (p: Pending): void => {
    record({ at: p.at, id: p.id, action: p.action, result: 'SKIPPED', from: p.from })
    if (release(p)) deps.onChange()
  }

  const schedule = (): void => {
    if (drainTimer !== null || queue.length === 0) return
    const wait = lastSentAt === null ? 0 : Math.max(0, lastSentAt + SPACING_MS - deps.now())
    drainTimer = deps.setTimer(() => {
      drainTimer = null
      const next = queue.shift()
      if (next && stillReady(next)) send(next)
      else if (next) skip(next)
      schedule()
    }, wait)
  }

  const canSendNow = (): boolean => queue.length === 0 && drainTimer === null && (lastSentAt === null || deps.now() - lastSentAt >= SPACING_MS)

  /** drops everything queued and every pending press; true when something was */
  const dropAll = (): boolean => {
    const had = pending.size > 0
    for (const p of queue) record({ at: p.at, id: p.id, action: p.action, result: 'DROPPED', from: p.from })
    queue = []
    if (drainTimer !== null) deps.clearTimer(drainTimer)
    drainTimer = null
    for (const p of pending.values()) if (p.timer !== null) deps.clearTimer(p.timer)
    pending.clear()
    return had
  }

  return {
    press(req, allowed, frame) {
      const from = req.local ? 'pc' : 'lan'
      latest = frame
      const rawId = typeof req.id === 'string' ? req.id : ''
      const control = controlFor(rawId)
      if (!control) return refuse(rawId, from, ACTION_UNKNOWN)
      const id = rawId as ControlId
      if (!allowed) return refuse(id, from, ACTIONS_OFF)
      if (!available(id)) return refuse(id, from, ACTION_UNAVAILABLE)
      if (control.kind === 'request' && control.guarded && !req.local) return refuse(id, from, ACTION_GUARDED_LOCAL_ONLY)
      if (pending.has(id)) return refuse(id, from, ACTION_PENDING)
      const state = stateOf(id, frame)
      // a state-bearing press carries the half the owner meant, from the lamp his screen showed (R22)
      const halves = halvesOf(control, state)
      const half = halves ? req.half : undefined
      if (halves && half === undefined) return refuse(id, from, ACTION_UNAVAILABLE)
      if (halves && !halves.includes(half!)) return refuse(id, from, ACTION_UNKNOWN)
      if (id === 'engage' && !engageReady(frame?.ship ?? null)) return refuse(id, from, ACTION_UNAVAILABLE)
      const action = actionFor(id, half)
      if (action === null) return refuse(id, from, ACTION_UNKNOWN)
      // the game already shows what the owner pressed for (a stale screen, or a press after the first was
      // confirmed): sending would undo it. Logged with the pressed half's action
      const target = halfTarget(id, half)
      if (target !== null && state === target) return refuse(id, from, ACTION_UNAVAILABLE, action)
      const now = canSendNow()
      if (!now && queue.length >= MAX_WAITING) return refuse(id, from, ACTION_QUEUE_FULL, action)

      // the state that confirms it; null (requests, ENGAGE, ESP without a reading): only time ends it. A queued ENGAGE
      // is checked again just before it leaves (stillReady)
      const expected = target
      const p: Pending = {
        id,
        action,
        holdMs: id === 'ping' ? pingHold(req.holdMs) : null,
        from,
        at: stamp(),
        expected,
        timer: null,
        sent: false,
        ...(id === 'engage' ? { destination: frame?.ship?.quantum?.destination ?? null } : {})
      }
      p.timer = deps.setTimer(() => {
        if (!release(p)) return
        if (!p.sent) unqueue(p, 'DROPPED')
        deps.onChange()
      }, PENDING_MS)
      pending.set(id, p)
      deps.onSound('press')
      if (now) send(p)
      else {
        queue.push(p)
        schedule()
      }
      deps.onChange()
      return null
    },

    async connected() {
      const mine = ++connection
      listed = null
      let names: string[] | null
      try {
        names = await deps.listActions()
      } catch {
        names = null
      }
      if (mine !== connection) return
      listed = names ? new Set(names) : null
      deps.onChange()
    },

    disconnected() {
      connection += 1
      latest = null
      const had = listed !== null
      listed = null
      if (dropAll() || had) deps.onChange()
    },

    cancel() {
      if (dropAll()) deps.onChange()
    },

    frame(frame) {
      latest = frame
      let changed = false
      for (const p of [...pending.values()]) {
        if (p.expected === null || stateOf(p.id, frame) !== p.expected) continue
        release(p)
        changed = true
        // reached before its turn came (pressed in the game too): sending it now would undo it
        if (!p.sent) unqueue(p, 'SKIPPED')
        else deps.onSound('confirm')
      }
      if (changed) deps.onChange()
    },

    view(allowed) {
      return {
        allowed,
        available: allowed && listed !== null ? CONTROL_IDS.filter(available) : [],
        pending: CONTROL_IDS.filter((id) => pending.has(id))
      }
    },

    log: () => entries.map((e) => ({ ...e }))
  }
}
