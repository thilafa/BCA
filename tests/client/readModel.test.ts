import { describe, expect, it } from 'vitest'
import { draftFromRead } from '../../src/client/components/readModel'
import { initialSkips } from '../../src/client/components/readLegs'
import { read } from './readFixtures'

const listed = (uncertain: string[]) => {
  const r = read()
  const pickups = [
    { locationId: 'tressler', rawLocation: 'Port Tressler', scu: null },
    { locationId: 'everus', rawLocation: 'Everus Harbor', scu: 10 },
    { locationId: 'tressler', rawLocation: 'Port Tressler', scu: 30 }
  ]
  return read({ fields: { ...r.fields, uncertain, objectives: [{ ...r.fields.objectives[0]!, pickupId: null, rawPickup: null, pickups }] } })
}

describe('draftFromRead: a place listed twice', () => {
  it('borrows the later amount together with its uncertain flag; the proposal still starts included (amber, RRF-R4)', () => {
    const draft = draftFromRead(listed(['objectives.0.pickups.2.scu']), ['C1:0'])
    expect(draft.legs['C1:0']).toEqual([
      { location: 'tressler', rawLocation: 'Port Tressler', scu: 30, uncertain: true },
      { location: 'everus', rawLocation: 'Everus Harbor', scu: 10, uncertain: false }
    ])
    expect(initialSkips(draft.legs)).toEqual(new Set())
  })

  it('a confident borrowed amount stays confident', () => {
    const draft = draftFromRead(listed([]), ['C1:0'])
    expect(draft.legs['C1:0']![0]).toEqual({ location: 'tressler', rawLocation: 'Port Tressler', scu: 30, uncertain: false })
  })
})
