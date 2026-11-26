import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { normalizeRead } from '@core/reader/normalize'
import { parseOcrLines } from '../../../src/main/reader/paddleParse'
import { CLEAN_SINGLE, line, MULTI_WRAPPED, NOISY, PANEL_LIST } from './ocrFixtures'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))

describe('parseOcrLines', () => {
  it('reads labels with their values in a second column', () => {
    const raw = parseOcrLines(CLEAN_SINGLE)
    expect(raw).toEqual({
      title: 'Covalex Shipping: Local Delivery',
      issuer: 'Covalex Independent Contractors',
      reward: '184,250',
      maxBoxSize: '16',
      objectives: [{ commodity: 'Agricium', scu: '0/64', pickup: null, pickups: [{ location: 'Baijini Point', scu: null }], destination: 'Seraphim Station' }],
      confidence: {
        title: 0.97,
        issuer: 0.97,
        reward: 0.97,
        maxBoxSize: 0.97,
        'objectives.0.commodity': 0.97,
        'objectives.0.scu': 0.97,
        'objectives.0.pickups.0.location': 0.97,
        'objectives.0.destination': 0.97
      }
    })
  })

  it('reads inline and below-label values, bullets, wrapped destinations and several objectives', () => {
    const raw = parseOcrLines(MULTI_WRAPPED)
    expect(raw.title).toBe('Senior | Medium Haul | from Everus Harbor')
    expect(raw.issuer).toBe('Red Wind Linehaul')
    expect(raw.reward).toBe('325,250')
    expect(raw.maxBoxSize).toBe('8')
    expect(raw.objectives).toEqual([
      { commodity: 'Hydrogen Fuel', scu: '0/58', pickup: null, pickups: [{ location: 'Everus Harbor', scu: null }], destination: 'HUR-L1 Green Glade Station' },
      { commodity: 'Quantum Fuel', scu: '12/121', pickup: null, pickups: [{ location: 'Everus Harbor', scu: null }], destination: 'Port Tressler' }
    ])
  })

  it('keeps noisy reads but never guesses: misread separators are unconfident, missing values are null', () => {
    const raw = parseOcrLines(NOISY)
    expect(raw.title).toBe('Bounty Hunter Wanted: Hauler')
    expect(raw.confidence.title).toBe(0.62)
    expect(raw.issuer).toBeNull()
    expect(raw.reward).toBe('184.250')
    expect(raw.confidence.reward).toBe(0.9) // the less sure of label and value
    expect(raw.maxBoxSize).toBeNull() // the label has no value next to or below it
    expect(raw.objectives).toEqual([
      { commodity: 'Agricium', scu: '0/64', pickup: null, pickups: [{ location: 'Baijini Point', scu: null }], destination: 'Seraphim Statlon' },
      { commodity: 'Scrap', scu: '0/32', pickup: null, pickups: [], destination: 'Port Olisar' }
    ])
    expect(raw.confidence['objectives.0.scu']).toBe(0.5) // "0I64": the slash was a guess
    expect(raw.confidence['objectives.0.pickups.0.location']).toBe(0.91) // two boxes on one row, the weaker one counts
    expect(raw.confidence['objectives.0.destination']).toBe(0.88)
    expect(raw.confidence['objectives.1.pickups.0.location']).toBeUndefined()
  })

  it('reads the objective list format (commodity above "<destination>: <done>/<total> SCU")', () => {
    const raw = parseOcrLines(PANEL_LIST)
    expect(raw.title).toBe('Covalex Shipping: Interstellar Run')
    expect(raw.reward).toBe('52,500')
    expect(raw.objectives).toEqual([
      { commodity: 'Medical Supplies', scu: '0/24', pickup: null, pickups: [], destination: 'Port Tressler' },
      { commodity: 'Scrap', scu: '4/16', pickup: null, pickups: [], destination: 'Everus Harbor' }
    ])
  })

  it('every "Collect X from …" line of a commodity is a pickup of its objective; amounts are not shown, so null', () => {
    const raw = parseOcrLines([
      line('Reward 1,000', 20),
      line('Collect Agricium from Baijini Point', 60),
      line('Collect Agricium from Port Tressler', 90, 40, 0.8),
      line('Collect Agricium from Baijini Point', 120),
      line('Deliver 0/64 SCU of Agricium to Seraphim Station', 150)
    ])
    expect(raw.objectives).toEqual([
      {
        commodity: 'Agricium',
        scu: '0/64',
        pickup: null,
        pickups: [
          { location: 'Baijini Point', scu: null },
          { location: 'Port Tressler', scu: null }
        ],
        destination: 'Seraphim Station'
      }
    ])
    expect(raw.confidence['objectives.0.pickups.0.location']).toBe(0.97)
    expect(raw.confidence['objectives.0.pickups.1.location']).toBe(0.8)
  })

  it('pickups still go one per objective when several objectives share a commodity and there is one place for each', () => {
    const raw = parseOcrLines([
      line('Reward 1,000', 20),
      line('Collect Scrap from Everus Harbor', 60),
      line('Collect Scrap from Port Tressler', 90),
      line('Deliver 0/8 SCU of Scrap to Seraphim Station', 120),
      line('Deliver 0/4 SCU of Scrap to Port Olisar', 150)
    ])
    expect(raw.objectives.map((o) => o.pickups)).toEqual([[{ location: 'Everus Harbor', scu: null }], [{ location: 'Port Tressler', scu: null }]])
  })

  it('a count without a slash is never a confident total', () => {
    const read = (scu: string) => parseOcrLines([line('Reward 1,000', 20), line(`Deliver ${scu} SCU of Agricium to Seraphim Station`, 60)])
    for (const misread of ['0164', '0764']) {
      const raw = read(misread)
      expect(raw.objectives[0]!.scu).toBe('0/64') // the 1 or 7 after the leading 0 was the slash
      expect(raw.confidence['objectives.0.scu']).toBeLessThanOrEqual(0.5)
      expect(normalizeRead(raw, ref, null).uncertain).toContain('objectives.0.scuTotal')
    }
    const bare = read('164')
    expect(bare.objectives[0]!.scu).toBe('164')
    expect(bare.confidence['objectives.0.scu']).toBeLessThanOrEqual(0.5)
    expect(read('0/164').confidence['objectives.0.scu']).toBe(0.97)
  })

  it('takes a reward or box size only from the start of the value, whole', () => {
    expect(parseOcrLines([line('Reward', 20), line('184 250 aUEC', 20, 300)]).reward).toBe('184 250')
    expect(parseOcrLines([line('Reward', 20), line('Tier 2 bonus 184,250', 20, 300)]).reward).toBeNull()
    expect(parseOcrLines([line('Max Container Size', 20), line('1 6 SCU', 20, 300)]).maxBoxSize).toBeNull()
    expect(parseOcrLines([line('Max Container Size', 20), line('16 SCU', 20, 300)]).maxBoxSize).toBe('16')
  })

  it('finds the box size in the description when there is no label', () => {
    const raw = parseOcrLines([line('Reward 1,000', 20), line('Deliver the 12 cargo boxes (all 4 SCU or smaller) to a freight elevator.', 60, 40, 0.92)])
    expect(raw.maxBoxSize).toBe('4')
    expect(raw.confidence.maxBoxSize).toBe(0.92)
  })

  it('gives nulls for what it cannot find', () => {
    expect(parseOcrLines([])).toEqual({ title: null, issuer: null, reward: null, maxBoxSize: null, objectives: [], confidence: {} })
    // no label anywhere: the layout is not recognized, so not even the top line is taken as the title
    expect(parseOcrLines([line('Some window', 20), line('Other text', 60)]).title).toBeNull()
    // a reward that does not read as a whole number is passed on whole, never cut down to a smaller one
    expect(parseOcrLines([line('Reward 184,25O aUEC', 20)]).reward).toBe('184,25')
    // a label without a value never takes the next label's value
    const bare = parseOcrLines([line('Reward', 20), line('Max Container Size: 8 SCU', 48)])
    expect(bare.reward).toBeNull()
    expect(bare.maxBoxSize).toBe('8')
  })

  it('feeds normalizeRead: confident clean reads are certain, guesses are amber', () => {
    const clean = normalizeRead(parseOcrLines(CLEAN_SINGLE), ref, null)
    expect(clean.reward).toBe(184250)
    expect(clean.maxBoxSize).toBe(16)
    expect(clean.objectives[0]).toMatchObject({ commodity: 'Agricium', scuTotal: 64 })
    expect(clean.objectives[0]!.destinationId).not.toBeNull()

    const noisy = normalizeRead(parseOcrLines(NOISY), ref, null)
    expect(noisy.objectives[0]!.scuTotal).toBe(64)
    expect(noisy.uncertain).toEqual(expect.arrayContaining(['title', 'maxBoxSize', 'objectives.0.scuTotal']))
  })
})
