import { describe, expect, it } from 'vitest'
import {
  BODY_HOT_MAJOR,
  BODY_HOT_MINOR,
  BODY_COLD_MAJOR,
  BODY_COLD_MINOR,
  DRUNK_MINOR,
  LOW_MAJOR,
  LOW_MINOR,
  RADIATION_MAJOR,
  footArmistice,
  footCells,
  footJurisdiction,
  sobriety
} from '@core/flight/footModel'
import type { ActorView, LogFlightState } from '@shared/telemetry'
import { FOOT_CELL_IDS } from '@shared/telemetry'

/** A healthy actor on foot with every reading known: every warning off. */
function actor(over: Partial<ActorView> = {}): ActorView {
  return {
    locomotion: 'onFoot', health: 1, oxygen: 1, hunger: 1, thirst: 1, bodyTemperature: 37, heartRate: 70,
    intoxication: 0, wallet: 1000, crimeStat: null,
    outside: { temperature: 20, radiation: 0, breathable: true, gravity: 1, pressure: 1 },
    jurisdiction: 'Hurston', place: null, crewRole: null, armistice: false, ...over
  }
}

const outside = (over: Partial<ActorView['outside']>): Partial<ActorView> => ({ outside: { ...actor().outside, ...over } })

/** Vitals present, no location or crime fields: what LIVE sends. */
function liveActor(over: Partial<ActorView> = {}): ActorView {
  return actor({ jurisdiction: null, armistice: null, crimeStat: null, ...over })
}

function log(over: Partial<LogFlightState> = {}): LogFlightState {
  return {
    armistice: null, jurisdiction: null, monitored: null, shipClass: null,
    quantum: { destination: null, calibrating: false, arrivedAt: null },
    hangarGrantedAt: null, crimeStatRaisedAt: null, ...over
  }
}

describe('footCells', () => {
  it('has the twelve cells in order, all quiet for a healthy actor', () => {
    const cells = footCells(actor(), log())
    expect(Object.keys(cells)).toEqual([...FOOT_CELL_IDS])
    expect(FOOT_CELL_IDS).toEqual(['eva', 'armistice', 'noAir', 'radiation', 'tooHot', 'tooCold', 'lowOxygen', 'hungry', 'thirsty', 'drunk', 'wanted', 'downed'])
    for (const id of FOOT_CELL_IDS) expect(cells[id], id).toBe(id === 'downed' ? 'na' : 'off')
  })

  it('lights EVA only in EVA, and is na without a locomotion', () => {
    expect(footCells(actor({ locomotion: 'eva' }), log()).eva).toBe('on')
    expect(footCells(actor({ locomotion: 'onFoot' }), log()).eva).toBe('off')
    expect(footCells(actor({ locomotion: 'seated' }), log()).eva).toBe('off')
    expect(footCells(actor({ locomotion: null }), log()).eva).toBe('na')
  })

  it("reads ARMISTICE from the actor, else the log's", () => {
    expect(footCells(actor({ armistice: true }), log({ armistice: false })).armistice).toBe('on')
    expect(footCells(actor({ armistice: false }), log({ armistice: true })).armistice).toBe('off')
    expect(footCells(actor({ armistice: null }), log({ armistice: true })).armistice).toBe('on')
    expect(footCells(actor({ armistice: null }), log()).armistice).toBe('na')
  })

  it('raises NO AIR only on a known unbreathable atmosphere', () => {
    expect(footCells(actor(outside({ breathable: false })), log()).noAir).toBe('major')
    expect(footCells(actor(outside({ breathable: true })), log()).noAir).toBe('off')
    expect(footCells(actor(outside({ breathable: null })), log()).noAir).toBe('na')
  })

  it('grades RADIATION: above 0 minor, from 1 major', () => {
    const at = (r: number | null) => footCells(actor(outside({ radiation: r })), log()).radiation
    expect(at(0)).toBe('off')
    expect(at(0.001)).toBe('minor')
    expect(at(RADIATION_MAJOR - 0.001)).toBe('minor')
    expect(at(RADIATION_MAJOR)).toBe('major')
    expect(at(null)).toBe('na')
    expect(RADIATION_MAJOR).toBe(1)
  })

  it('grades TOO HOT from 38.5 °C (minor) and 40 °C (major)', () => {
    const at = (t: number) => footCells(actor({ bodyTemperature: t }), log()).tooHot
    expect([BODY_HOT_MINOR, BODY_HOT_MAJOR]).toEqual([38.5, 40])
    expect(at(38.49)).toBe('off')
    expect(at(38.5)).toBe('minor')
    expect(at(39.99)).toBe('minor')
    expect(at(40)).toBe('major')
    expect(footCells(actor({ bodyTemperature: null }), log()).tooHot).toBe('na')
  })

  it('grades TOO COLD from 35 °C (minor) and 33 °C (major)', () => {
    const at = (t: number) => footCells(actor({ bodyTemperature: t }), log()).tooCold
    expect([BODY_COLD_MINOR, BODY_COLD_MAJOR]).toEqual([35, 33])
    expect(at(35.01)).toBe('off')
    expect(at(35)).toBe('minor')
    expect(at(33.01)).toBe('minor')
    expect(at(33)).toBe('major')
    expect(footCells(actor({ bodyTemperature: null }), log()).tooCold).toBe('na')
  })

  it('grades LOW OXYGEN, HUNGRY and THIRSTY below 0.25 (minor) and 0.10 (major)', () => {
    expect([LOW_MINOR, LOW_MAJOR]).toEqual([0.25, 0.1])
    for (const [cell, field] of [['lowOxygen', 'oxygen'], ['hungry', 'hunger'], ['thirsty', 'thirst']] as const) {
      const at = (v: number | null) => footCells(actor({ [field]: v }), log())[cell]
      expect(at(0.25), cell).toBe('off')
      expect(at(0.2499), cell).toBe('minor')
      expect(at(0.1), cell).toBe('minor')
      expect(at(0.0999), cell).toBe('major')
      expect(at(-0.5), cell).toBe('major')
      expect(at(null), cell).toBe('na')
    }
  })

  it('raises DRUNK (minor) from 0.5', () => {
    expect(DRUNK_MINOR).toBe(0.5)
    expect(footCells(actor({ intoxication: 0.4999 }), log()).drunk).toBe('off')
    expect(footCells(actor({ intoxication: 0.5 }), log()).drunk).toBe('minor')
    expect(footCells(actor({ intoxication: 1.7 }), log()).drunk).toBe('minor')
    expect(footCells(actor({ intoxication: null }), log()).drunk).toBe('na')
  })

  it('follows the telemetry crime stat when it is known (5.0), the log only when it is not (LIVE) (R30)', () => {
    const raised = log({ crimeStatRaisedAt: '2026-12-05T10:00:00.000Z' })
    expect(footCells(actor({ crimeStat: 2 }), log()).wanted).toBe('major')
    expect(footCells(actor({ crimeStat: 0 }), log()).wanted).toBe('off')
    // the fine is paid: telemetry reads 0 while the log keeps the old increase
    expect(footCells(actor({ crimeStat: 0 }), raised).wanted).toBe('off')
    expect(footCells(actor({ crimeStat: null }), raised).wanted).toBe('major')
    expect(footCells(actor({ crimeStat: null }), log()).wanted).toBe('off')
    expect(footCells(null, log()).wanted).toBe('na')
    expect(footCells(null, raised).wanted).toBe('major')
  })

  it('shows DOWNED as unavailable, always', () => {
    expect(footCells(actor(), log()).downed).toBe('na')
    expect(footCells(actor({ health: 0 }), log()).downed).toBe('na')
    expect(footCells(null, log()).downed).toBe('na')
  })

  it('reads NaN readings as unavailable, never as a warning', () => {
    const cells = footCells(actor({ oxygen: NaN, bodyTemperature: NaN, intoxication: NaN, ...outside({ radiation: NaN }) }), log())
    expect(cells).toMatchObject({ lowOxygen: 'na', tooHot: 'na', tooCold: 'na', drunk: 'na', radiation: 'na' })
  })

  it('without an actor: status cells from the log, warnings na, WANTED only on a logged increase', () => {
    expect(footCells(null, log({ armistice: true }))).toEqual({
      eva: 'na', armistice: 'on', noAir: 'na', radiation: 'na', tooHot: 'na', tooCold: 'na', lowOxygen: 'na',
      hungry: 'na', thirsty: 'na', drunk: 'na', wanted: 'na', downed: 'na'
    })
    expect(footCells(null, log()).armistice).toBe('na')
    expect(footCells(null, log({ crimeStatRaisedAt: '2026-12-05T10:00:00.000Z' })).wanted).toBe('major')
  })

  it('falls back to the log for a LIVE-shaped actor', () => {
    const l = log({ armistice: true, jurisdiction: 'Stanton', crimeStatRaisedAt: '2026-12-05T10:00:00.000Z' })
    const cells = footCells(liveActor(), l)
    expect(cells.armistice).toBe('on')
    expect(cells.wanted).toBe('major')
    expect(footCells(liveActor(), log()).armistice).toBe('na')
    expect(footJurisdiction(liveActor(), l)).toBe('Stanton')
    expect(footArmistice(liveActor(), l)).toBe(true)
  })
})

describe('footJurisdiction and footArmistice', () => {
  it("prefer the actor's reading, else the log's, else null", () => {
    expect(footJurisdiction(actor({ jurisdiction: 'Hurston' }), log({ jurisdiction: 'Stanton' }))).toBe('Hurston')
    expect(footJurisdiction(null, log({ jurisdiction: 'Stanton' }))).toBe('Stanton')
    expect(footJurisdiction(null, log())).toBeNull()
    expect(footArmistice(actor({ armistice: false }), log({ armistice: true }))).toBe(false)
    expect(footArmistice(null, log({ armistice: false }))).toBe(false)
    expect(footArmistice(null, log())).toBeNull()
  })
})

describe('sobriety', () => {
  it('is 1 − intoxication, clamped to 0..1; unknown stays unknown', () => {
    expect(sobriety(0)).toBe(1)
    expect(sobriety(0.25)).toBe(0.75)
    expect(sobriety(1.7)).toBe(0)
    expect(sobriety(-0.3)).toBe(1)
    expect(sobriety(null)).toBeNull()
    expect(sobriety(NaN)).toBeNull()
  })
})
