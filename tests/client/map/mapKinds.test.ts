// Polish 1 §11: the colour, label and 3D model of each kind of place on the route map (pure).
import { describe, expect, it } from 'vitest'
import { KIND_COLOR, KIND_LABEL, MODEL_PX, bodyColor, bodyKind, markerKind, markerLook } from '../../../src/client/components/map/mapKinds'

describe('kind colours (§11)', () => {
  it('planets are sand, moons blue-grey, stations white/steel, gateways lilac', () => {
    expect(KIND_COLOR.planet).toBe('#b89b6a')
    expect(KIND_COLOR.moon).toBe('#7f97a6')
    expect(KIND_COLOR.station).toBe('#d8dee0')
    expect(KIND_COLOR.gateway).toBe('#9b8ec4')
  })

  it('no kind takes cyan (actions) or magenta (the route)', () => {
    for (const c of Object.values(KIND_COLOR)) expect(['#4fd1d9', '#d946ef']).not.toContain(c)
  })

  it('a planet or moon sphere takes its kind colour; a jump point stays neutral steel', () => {
    expect(bodyColor('planet')).toBe('#b89b6a')
    expect(bodyColor('moon')).toBe('#7f97a6')
    expect(bodyColor('jumppoint')).toBe('#6b7479')
  })

  it('names each kind for the cards and the legend', () => {
    expect(bodyKind('planet')).toBe('planet')
    expect(bodyKind('moon')).toBe('moon')
    expect(bodyKind('star')).toBeNull()
    expect(bodyKind('jumppoint')).toBeNull()
    expect(markerKind('station')).toBe('station')
    expect(markerKind('gateway')).toBe('gateway')
    // a city or outpost is drawn at its planet or moon
    expect(markerKind('outpost')).toBe('surface')
    expect([KIND_LABEL.planet, KIND_LABEL.moon, KIND_LABEL.station, KIND_LABEL.gateway, KIND_LABEL.surface]).toEqual(['PLANET', 'MOON', 'STATION', 'GATEWAY', 'SURFACE'])
  })
})

describe('the model each place is drawn with (§11)', () => {
  it('a station outside the run is the white/steel station model', () => {
    expect(markerLook({ kind: 'station', color: null, stop: false })).toEqual({ model: 'station', color: '#d8dee0', px: MODEL_PX.station.place })
  })

  it('a route stop keeps its location colour and is drawn larger', () => {
    expect(markerLook({ kind: 'station', color: '#a76b5e', stop: true })).toEqual({ model: 'station', color: '#a76b5e', px: MODEL_PX.station.stop })
    expect(MODEL_PX.station.stop).toBeGreaterThan(MODEL_PX.station.place)
  })

  it('a place of the run keeps its location colour even where it is no stop', () => {
    expect(markerLook({ kind: 'station', color: '#5e8aa7', stop: false }).color).toBe('#5e8aa7')
  })

  it('a gateway is the lilac portal ring, larger than a station', () => {
    expect(markerLook({ kind: 'gateway', color: null, stop: false })).toEqual({ model: 'gateway', color: '#9b8ec4', px: MODEL_PX.gateway.place })
    expect(MODEL_PX.gateway.place).toBeGreaterThan(MODEL_PX.station.place)
    expect(MODEL_PX.gateway.stop).toBeGreaterThan(MODEL_PX.station.stop)
  })

  it("a surface stop (collapsed onto its body) stays the flat pin in its location colour", () => {
    expect(markerLook({ kind: 'outpost', color: '#5e8aa7', stop: true })).toEqual({ model: 'pin', color: '#5e8aa7', px: MODEL_PX.pin.stop })
  })
})
