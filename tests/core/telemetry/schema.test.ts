import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { RPC, SCHEMA_BUILDS, messageType, telemetryRoot } from '@core/telemetry/schema'

interface DumpField {
  message: string
  field: string
  number: number
}

/** Every field of every message in the extraction dump; nested messages are qualified with their parents. */
function parseDump(dump: string): DumpField[] {
  const out: DumpField[] = []
  const stack: { indent: number; name: string }[] = []
  for (const raw of dump.split('\n')) {
    if (!raw.trim() || raw.startsWith('===')) continue
    const indent = raw.length - raw.trimStart().length
    const line = raw.trim()
    if (line.startsWith('enum ') || line.startsWith('service ') || line.startsWith('rpc ')) continue
    const open = /^message (\w+)$/.exec(line)
    if (open) {
      while (stack.length && stack[stack.length - 1]!.indent >= indent) stack.pop()
      stack.push({ indent, name: open[1]! })
      continue
    }
    const field = /(\w+) = (\d+)$/.exec(line)
    if (field && stack.length) out.push({ message: stack.map((s) => s.name).join('.'), field: field[1]!, number: Number(field[2]) })
  }
  return out
}

describe('vendored telemetry schema', () => {
  it('contains LIVE 4.10.3 exactly', () => {
    const dump = readFileSync('docs/design/flight-hud/schema-live-4.10.3.txt', 'utf8')
    const fields = parseDump(dump)
    expect(fields).toHaveLength(131)
    for (const { message, field, number } of fields) {
      expect(messageType(message).fields[field]?.id, `${message}.${field}`).toBe(number)
    }
  })

  it('adds the 5.0 fields without renumbering', () => {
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

  it('names the service methods and the schema builds', () => {
    const service = telemetryRoot().lookupService('sc.game.telemetry.v1.GameTelemetryService')
    expect(Object.keys(service.methods).sort()).toEqual(['ListTriggerableActions', 'TelemetryStream', 'TriggerGameAction'])
    for (const path of Object.values(RPC)) expect(path.startsWith('/sc.game.telemetry.v1.GameTelemetryService/')).toBe(true)
    expect(SCHEMA_BUILDS).toEqual(['4.10.201.48085', '5.0.203.46557'])
  })
})
