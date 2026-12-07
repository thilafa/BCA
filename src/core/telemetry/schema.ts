import protobuf from 'protobufjs'
import source from './sc_telemetry.proto?raw'

const PACKAGE = 'sc.game.telemetry.v1'

/** Builds the vendored schema covers: LIVE 4.10.3 (extracted by BCA) and PTU 5.0 (MIT reconstruction). */
export const SCHEMA_BUILDS = ['4.10.201.48085', '5.0.203.46557'] as const

/** gRPC method paths of the game's telemetry service. */
export const RPC = {
  stream: `/${PACKAGE}.GameTelemetryService/TelemetryStream`,
  trigger: `/${PACKAGE}.GameTelemetryService/TriggerGameAction`,
  list: `/${PACKAGE}.GameTelemetryService/ListTriggerableActions`
} as const

let root: protobuf.Root | undefined

/** The vendored schema, parsed once. Field names keep their snake_case spelling. */
export function telemetryRoot(): protobuf.Root {
  root ??= protobuf.parse(source, { keepCase: true }).root
  return root
}

/** A message type of the telemetry package by name without the package; nested messages are dotted. */
export function messageType(name: string): protobuf.Type {
  return telemetryRoot().lookupType(`${PACKAGE}.${name}`)
}
