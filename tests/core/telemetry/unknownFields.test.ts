import { describe, expect, it } from 'vitest'
import { messageType } from '@core/telemetry/schema'
import { unknownMessages } from '@core/telemetry/unknownFields'
import { FLYING, encodeFrame, withUnknownField } from '../../builders/telemetry'

const FRAME = () => messageType('TelemetryStreamResponse')

describe('unknownMessages', () => {
  it('reports nothing for a frame that matches the schema', () => {
    expect(unknownMessages(encodeFrame(FLYING), FRAME())).toEqual([])
  })
  it('names the message that carries an unknown field number', () => {
    const bytes = withUnknownField(encodeFrame(FLYING), ['vehicle', 'state', 'flight', 'instruments'], 42)
    expect(unknownMessages(bytes, FRAME())).toEqual(['VehicleFlightInstruments'])
  })
  it('names several messages, sorted and distinct', () => {
    const once = withUnknownField(encodeFrame(FLYING), ['vehicle', 'state', 'doors'], 40)
    const twice = withUnknownField(once, ['vehicle', 'state', 'doors'], 41)
    const bytes = withUnknownField(twice, ['vehicle', 'state'], 50)
    expect(unknownMessages(bytes, FRAME())).toEqual(['VehicleDoorState', 'VehicleState'])
  })
  it('survives truncated bytes', () => {
    expect(() => unknownMessages(encodeFrame(FLYING).subarray(0, 9), FRAME())).not.toThrow()
  })
  it('survives garbage', () => {
    expect(unknownMessages(new Uint8Array([0xff, 0xff, 0xff, 0xff]), FRAME())).toEqual([])
    expect(unknownMessages(new Uint8Array([0x1b, 0x01]), FRAME())).toEqual([]) // a group tag stops the scan
  })
})
