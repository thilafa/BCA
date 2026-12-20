import protobuf from 'protobufjs'
import types from './proto/sc/game/telemetry/v1/types.proto?raw'
import api from './proto/sc/game/telemetry/v1/api.proto?raw'

const PACKAGE = 'sc.game.telemetry.v1'

/**
 * Where the vendored schema comes from: CIG's Star Citizen SDK, copied unchanged with its licence
 * (src/core/telemetry/proto/README.md). Each SDK release matches one game version; update the copy from the SDK release
 * that matches the game (docs/RELEASING.md).
 */
export const SCHEMA_SOURCE = {
  sdk: 'cig-oss/starcitizen-sdk@6142464dc436238ea2b69ba714de5605272742ea',
  game: 'Star Citizen Alpha 5.0.0',
  package: PACKAGE
} as const

/** gRPC method paths of the game's telemetry service. */
export const RPC = {
  stream: `/${PACKAGE}.GameTelemetryService/TelemetryStream`,
  trigger: `/${PACKAGE}.GameTelemetryService/TriggerGameAction`,
  list: `/${PACKAGE}.GameTelemetryService/ListTriggerableActions`
} as const

let root: protobuf.Root | undefined

/** The vendored schema (types.proto, then api.proto, which imports it), parsed once. Field names keep their snake_case spelling. */
export function telemetryRoot(): protobuf.Root {
  if (!root) {
    const next = new protobuf.Root()
    protobuf.parse(types, next, { keepCase: true })
    protobuf.parse(api, next, { keepCase: true })
    next.resolveAll()
    root = next
  }
  return root
}

/** A message type of the telemetry package by name without the package; nested messages are dotted. */
export function messageType(name: string): protobuf.Type {
  return telemetryRoot().lookupType(`${PACKAGE}.${name}`)
}
