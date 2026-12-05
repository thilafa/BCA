// The two action RPCs as the gate uses them, against the fake game.
import { afterEach, describe, expect, it } from 'vitest'
import { listTriggerableActions, triggerGameAction } from '../../src/main/telemetry/gameActions'
import { startFakeGame } from '../../scripts/fake-game-server.mjs'

const games: Awaited<ReturnType<typeof startFakeGame>>[] = []
afterEach(async () => {
  for (const g of games.splice(0)) await g.stop()
})
async function fakeGame(opts?: Parameters<typeof startFakeGame>[0]): Promise<Awaited<ReturnType<typeof startFakeGame>>> {
  const game = await startFakeGame(opts)
  games.push(game)
  return game
}

describe('game actions', () => {
  it('lists the action names', async () => {
    const game = await fakeGame()
    expect(await listTriggerableActions(game.port)).toEqual(['v_lights_on', 'v_lights_off', 'v_deploy_landing_system', 'v_retract_landing_system', 'v_atc_request', 'v_invoke_ping', 'v_eject'])
  })

  it('gives no list on LIVE 4.10 (UNIMPLEMENTED) or a closed port', async () => {
    const game = await fakeGame({ live410: true })
    expect(await listTriggerableActions(game.port)).toBeNull()
    const port = game.port
    await game.stop()
    games.splice(0)
    expect(await listTriggerableActions(port)).toBeNull()
  })

  it('triggers with and without hold_ms and answers the status name without its prefix', async () => {
    const game = await fakeGame()
    expect(await triggerGameAction(game.port, 'v_lights_on', null)).toBe('OK')
    expect(await triggerGameAction(game.port, 'v_invoke_ping', 2000)).toBe('OK')
    expect(game.triggered).toEqual([
      { action: 'v_lights_on', holdMs: null },
      { action: 'v_invoke_ping', holdMs: 2000 }
    ])
    game.setReply('v_lights_off', 4)
    expect(await triggerGameAction(game.port, 'v_lights_off', null)).toBe('RATE_LIMITED')
  })

  it('answers a transport failure in capitals', async () => {
    const game = await fakeGame({ live410: true })
    expect(await triggerGameAction(game.port, 'v_lights_on', null)).toBe('UNIMPLEMENTED')
  })
})
