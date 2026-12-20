import { messageType, RPC } from '@core/telemetry/schema'
import { callGrpcUnary } from './grpcUnary'
import { bearer } from './passphrase'

const STATUS_PREFIX = 'TRIGGER_GAME_ACTION_STATUS_'

/**
 * One TriggerGameAction to the game on 127.0.0.1:<port>, with the passphrase. Resolves to the status name without its
 * prefix (`OK`, `RATE_LIMITED`…), or a transport failure in capitals (`REFUSED`, `TIMEOUT`, `UNIMPLEMENTED`,
 * `UNAUTHENTICATED`, `PROTOCOL`). Never throws; never retries.
 */
export async function triggerGameAction(port: number, passphrase: string | null, action: string, holdMs: number | null): Promise<string> {
  const req = messageType('TriggerGameActionRequest')
  const request = req.encode(req.fromObject(holdMs === null ? { action_name: action } : { action_name: action, hold_ms: holdMs })).finish()
  const result = await callGrpcUnary({ port, path: RPC.trigger, request, authorization: passphrase === null ? null : bearer(passphrase) })
  if (!result.ok) return result.error.toUpperCase()
  try {
    const res = messageType('TriggerGameActionResponse')
    const { status } = res.toObject(res.decode(result.response), { enums: String, defaults: true }) as { status: unknown }
    return typeof status === 'string' ? status.replace(STATUS_PREFIX, '') : 'PROTOCOL'
  } catch {
    return 'PROTOCOL'
  }
}

/** ListTriggerableActions, with the passphrase: the action names the game offers, or null when the call failed. */
export async function listTriggerableActions(port: number, passphrase: string | null): Promise<string[] | null> {
  const result = await callGrpcUnary({ port, path: RPC.list, request: new Uint8Array(0), authorization: passphrase === null ? null : bearer(passphrase) })
  if (!result.ok) return null
  try {
    const res = messageType('ListTriggerableActionsResponse')
    const { actions } = res.toObject(res.decode(result.response), { defaults: true }) as { actions: { action_name?: unknown }[] }
    return actions.flatMap((a) => (typeof a.action_name === 'string' && a.action_name !== '' ? [a.action_name] : []))
  } catch {
    return null
  }
}
