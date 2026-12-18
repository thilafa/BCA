import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { RPC, SCHEMA_SOURCE, messageType, telemetryRoot } from '@core/telemetry/schema'

describe('vendored telemetry schema', () => {
  it('is the unchanged copy of the SDK schema, with its licence', () => {
    const dir = 'src/core/telemetry/proto/'
    expect(readFileSync(dir + 'LICENSE', 'utf8')).toContain('Star Citizen Developer Terms and Licence')
    expect(readFileSync(dir + 'README.md', 'utf8')).toContain(SCHEMA_SOURCE.sdk.split('@')[1]!)
    expect(readFileSync(dir + 'sc/game/telemetry/v1/api.proto', 'utf8')).toContain('import "sc/game/telemetry/v1/types.proto";')
  })

  it('declares presence where the game leaves a reading out', () => {
    expect(messageType('VehicleFlightInstruments').fields['altitude']!.options?.['proto3_optional']).toBe(true)
    expect(messageType('VehicleFlightInstruments').fields['quantum_fuel']!.options?.['proto3_optional']).toBe(true)
    expect(messageType('VehicleState').fields['health']!.options?.['proto3_optional']).toBe(true)
  })

  it('keeps the field numbers BCA reads', () => {
    expect(messageType('VehicleState').fields['quantum_travel']!.id).toBe(13)
    expect(messageType('VehicleState').fields['shields']!.id).toBe(10)
    expect(messageType('VehicleState').fields['health']!.id).toBe(11)
    expect(messageType('VehicleState').fields['master_mode']!.id).toBe(12)
    expect(messageType('ActorState').fields['location']!.id).toBe(6)
    expect(messageType('ActorState').fields['crime_stat']!.id).toBe(8)
    expect(messageType('TelemetryStreamResponse').fields['header']!.id).toBe(1)
    expect(messageType('TelemetryStreamResponse').fields['game']!.id).toBe(9)
  })

  it('round-trips a frame', () => {
    const T = messageType('TelemetryStreamResponse')
    const bytes = T.encode(T.fromObject({ vehicle: { state: { name: 'C2', flight: { instruments: { speed: 217 } } } } })).finish()
    expect(T.toObject(T.decode(bytes)).vehicle.state.flight.instruments.speed).toBeCloseTo(217)
  })

  it('names the service methods and the schema source', () => {
    const service = telemetryRoot().lookupService('sc.game.telemetry.v1.GameTelemetryService')
    expect(Object.keys(service.methods).sort()).toEqual(['ListTriggerableActions', 'TelemetryStream', 'TriggerGameAction'])
    for (const path of Object.values(RPC)) expect(path.startsWith('/sc.game.telemetry.v1.GameTelemetryService/')).toBe(true)
    expect(SCHEMA_SOURCE.package).toBe('sc.game.telemetry.v1')
  })
})
