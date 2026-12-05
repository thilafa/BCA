// End to end: a press goes through the real gate, the real unary call and the fake game, wired as src/main/index.ts
// wires them (the telemetry reader's status drives connected/disconnected, its frames go through liveFrame to the gate).
import { afterEach, describe, expect, it } from 'vitest'
import type { FlightState } from '@shared/telemetry'
import { ACTION_PENDING, ACTION_UNAVAILABLE, ACTIONS_OFF } from '@shared/protocol'
import { createActionGate, type ActionGate } from '../../src/main/telemetry/actionGate'
import { listTriggerableActions, triggerGameAction } from '../../src/main/telemetry/gameActions'
import { createLiveFrame, type LiveFrame } from '../../src/main/telemetry/liveFrame'
import { createTelemetryReader, type TelemetryReader } from '../../src/main/telemetry/reader'
import { startFakeGame } from '../../scripts/fake-game-server.mjs'
import { FLYING } from '../builders/telemetry'

type FakeGame = Awaited<ReturnType<typeof startFakeGame>>

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function until(check: () => boolean): Promise<void> {
  const end = Date.now() + 3000
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await sleep(5)
  }
}

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c()
})

/** FLYING with the gear down, as the game reports it once the deploy went through */
const GEAR_DOWN = (() => {
  const frame = structuredClone(FLYING) as { vehicle: { state: { flight: { state: { gear: string } } } } }
  frame.vehicle.state.flight.state.gear = 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED'
  return frame
})()

interface Wired {
  game: FakeGame
  gate: ActionGate
  live: LiveFrame
  reader: TelemetryReader
  /** TriggerGameAction calls BCA made, whatever the game answered */
  triggers: string[]
  /** ListTriggerableActions calls BCA made */
  lists: number
  allowed: { on: boolean }
}

async function wire(opts: { live410?: boolean; allowed: boolean }): Promise<Wired> {
  const game = await startFakeGame({ live410: opts.live410 })
  cleanups.push(() => game.stop())
  const allowed = { on: opts.allowed }
  const live = createLiveFrame()
  const w = { game, live, triggers: [] as string[], lists: 0, allowed } as Wired
  w.gate = createActionGate({
    trigger: (action, holdMs) => {
      w.triggers.push(action)
      return triggerGameAction(game.port, action, holdMs)
    },
    listActions: () => {
      w.lists += 1
      return listTriggerableActions(game.port)
    },
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (t) => clearTimeout(t),
    onChange: () => undefined,
    onSound: () => undefined
  })
  const isLive = (state: FlightState): boolean => state === 'connected' || state === 'schema-mismatch'
  let actionsLive = false
  w.reader = createTelemetryReader({
    port: game.port,
    retryMs: 30,
    backoffMs: 120,
    onFrame: (frame) => {
      live.frame(frame)
      w.gate.frame(live.current())
    },
    onStatus: (status) => {
      live.status(status.state)
      const nowLive = isLive(status.state)
      if (nowLive && !actionsLive) void w.gate.connected()
      if (!nowLive && actionsLive) w.gate.disconnected()
      actionsLive = nowLive
    }
  })
  cleanups.push(() => w.reader.stop())
  w.reader.start()
  await until(() => game.streams === 1)
  game.push(FLYING)
  await until(() => w.reader.status.state === 'connected' && live.current() !== null)
  // the list is asked for once per connection, whatever the setting (R23)
  await until(() => w.lists === 1)
  await sleep(50) // the list's answer
  return w
}

describe('flight actions end to end', () => {
  it('setting on, connected: GEAR from a retracted gear sends v_deploy_landing_system exactly once', async () => {
    const w = await wire({ allowed: true })
    await until(() => w.gate.view(true).available.includes('gear'))

    expect(w.gate.press({ id: 'gear', half: 'on', local: true }, w.allowed.on, w.live.current())).toBeNull()
    // a double tap while pending is ignored
    expect(w.gate.press({ id: 'gear', half: 'on', local: false }, w.allowed.on, w.live.current())).toBe(ACTION_PENDING)
    await until(() => w.game.triggered.length === 1)
    await sleep(400) // past the spacing: nothing else leaves
    expect(w.game.triggered).toEqual([{ action: 'v_deploy_landing_system', holdMs: null }])
    expect(w.gate.view(true).pending).toEqual(['gear'])

    // the game reports the gear down: pending clears, nothing more is sent
    w.game.push(GEAR_DOWN)
    await until(() => w.gate.view(true).pending.length === 0)
    expect(w.game.triggered).toHaveLength(1)
    expect(w.gate.log().map((e) => [e.id, e.action, e.result, e.from])).toEqual([
      ['gear', '', ACTION_PENDING, 'lan'],
      ['gear', 'v_deploy_landing_system', 'OK', 'pc']
    ])
    expect(w.lists).toBe(1)
  })

  it('LIVE 4.10 (UNIMPLEMENTED): no TriggerGameAction is ever made, every key unavailable', async () => {
    const w = await wire({ live410: true, allowed: true })
    expect(w.gate.view(true).available).toEqual([])
    expect(w.gate.press({ id: 'gear', half: 'on', local: true }, w.allowed.on, w.live.current())).toBe(ACTION_UNAVAILABLE)
    expect(w.gate.press({ id: 'lights', half: 'off', local: true }, w.allowed.on, w.live.current())).toBe(ACTION_UNAVAILABLE)
    await sleep(400)
    expect(w.triggers).toEqual([])
    expect(w.game.triggered).toEqual([])
  })

  it('setting off: the list is still read once, nothing is sent', async () => {
    const w = await wire({ allowed: false })
    expect(w.lists).toBe(1)
    expect(w.gate.view(false)).toEqual({ allowed: false, available: [], pending: [] })
    expect(w.gate.press({ id: 'gear', half: 'on', local: true }, w.allowed.on, w.live.current())).toBe(ACTIONS_OFF)
    expect(w.gate.press({ id: 'ping', local: true }, w.allowed.on, w.live.current())).toBe(ACTIONS_OFF)
    await sleep(400)
    expect(w.triggers).toEqual([])
    expect(w.game.triggered).toEqual([])
  })
})
