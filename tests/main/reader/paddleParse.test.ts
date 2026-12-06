import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadReferenceData } from '@core/data/load'
import { normalizeRead, readNotes } from '@core/reader/normalize'
import { parseOcrLines, type OcrLine } from '../../../src/main/reader/paddleParse'
import { CLEAN_SINGLE, line, MULTI_WRAPPED, NOISY, PANEL_LIST } from './ocrFixtures'

const ref = loadReferenceData(resolve(__dirname, '../../../data/reference'))
const idOf = (name: string): string => ref.locations.find((l) => l.name === name)!.id
/** PaddleOCR's lines for one of the owner's real Offers screenshots (the images stay out of the repo) */
const ownerLines = (name: string): OcrLine[] => JSON.parse(readFileSync(resolve(__dirname, `../../fixtures/ocr/owner-${name}.lines.json`), 'utf8')) as OcrLine[]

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
    // a letter O for the delivered zero only: read as printed; an O in the total is still a guess
    expect(read('O/164').objectives[0]!.scu).toBe('0/164')
    expect(read('OO/164').confidence['objectives.0.scu']).toBe(0.97)
    expect(read('0/1O4').objectives[0]!.scu).toBe('0/104')
    expect(read('0/1O4').confidence['objectives.0.scu']).toBeLessThanOrEqual(0.5)
    // still subject to the normal confidence floor
    expect(normalizeRead(parseOcrLines([line('Reward 1,000', 20), line('Deliver O/164 SCU of Agricium to Seraphim Station', 60, 40, 0.6)]), ref, null).uncertain).toContain('objectives.0.scuTotal')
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
    expect(noisy.uncertain).toEqual(expect.arrayContaining(['title', 'objectives.0.scuTotal']))
    // the max box size label had no value: absent, not a doubt
    expect(noisy.uncertain).not.toContain('maxBoxSize')
  })

  it("reads a real Offers page: tab bar, two-line title with rep tag, bullets OCR'd as letters, a wrapped destination and box size", () => {
    const raw = parseOcrLines(ownerLines('endgame-gaslight'))
    expect(raw.title).toBe('Endgame, Gaslight > Ruin Station | Senior - L')
    expect(raw.reward).toBe('1,268,250')
    expect(raw.maxBoxSize).toBe('32') // "(32 SCU or" / "smaller)" over two lines of the details
    expect(raw.objectives).toEqual([
      {
        commodity: 'Carbon',
        scu: '0/556',
        pickup: null,
        pickups: [
          { location: 'Endgame', scu: null },
          { location: 'Gaslight', scu: null }
        ],
        destination: 'Ruin Station above Pyro VI'
      }
    ])
    // the bullet box ("0", "D") is not part of the line, so it does not lower its confidence
    expect(raw.confidence['objectives.0.destination']).toBe(0.984)
    expect(raw.confidence['objectives.0.pickups.0.location']).toBe(1)
    // "O/556": only the delivered count is a letter O, and it is never stored: the total is read as printed
    expect(raw.confidence['objectives.0.scu']).toBe(0.984)

    const fields = normalizeRead(raw, ref, null)
    expect(fields).toMatchObject({ title: 'Endgame, Gaslight > Ruin Station | Senior - L', reward: 1268250, maxBoxSize: 32 })
    expect(fields.objectives[0]).toMatchObject({ commodity: 'Carbon', scuTotal: 556, destinationId: idOf('Ruin Station') })
    expect(fields.objectives[0]!.pickups!.map((p) => p.locationId)).toEqual([idOf('Endgame'), idOf('Gaslight')])
    expect(fields.uncertain).toEqual([])
  })

  it('reads a real Offers page whose game text left the destination as a placeholder', () => {
    const raw = parseOcrLines(ownerLines('waste-placeholder'))
    // the title wraps onto a line that also holds a cut rep tag ("L[200-4,000")
    expect(raw.title).toBe("Stanton Gateway, Rat's Nest > Destinationname | Senior - L")
    expect(raw.reward).toBe('1,691,000')
    expect(raw.maxBoxSize).toBe('32')
    expect(raw.objectives).toEqual([
      {
        commodity: 'Waste',
        scu: '0/512',
        pickup: null,
        pickups: [
          { location: 'Stanton Gateway', scu: null },
          { location: "Rat's Nest", scu: null },
          { location: 'Patch City', scu: null }
        ],
        destination: 'DestinationAddress'
      }
    ])

    const fields = normalizeRead(raw, ref, null)
    expect(fields.title).toBe("Stanton Gateway, Rat's Nest > Destinationname | Senior - L")
    expect(fields.objectives[0]).toMatchObject({ commodity: 'Waste', scuTotal: 512, destinationId: null, rawDestination: 'DestinationAddress' })
    // "Stanton Gateway" is in Nyx and in Pyro; the contract's other places are all in Pyro
    expect(fields.objectives[0]!.pickups!.map((p) => p.locationId)).toEqual([idOf('Stanton Gateway (Pyro)'), idOf("Rat's Nest"), idOf('Patch City')])
    // the Pyro gateway is inferred from the other places, so it is a guess too
    expect(fields.uncertain).toEqual(['objectives.0.pickups.0.location', 'objectives.0.destination'])
    expect(readNotes(fields)).toEqual(['GAME DID NOT NAME THE DESTINATION'])
  })

  it('reads a real Offers page whose panel divider sits on the Deliver row, with a destination wrapped onto the next line', () => {
    const raw = parseOcrLines(ownerLines('multipickup-deliver'))
    expect(raw.title).toBe('Endgame, Patch City > Starlight Service Station |Senior - L')
    expect(raw.reward).toBe('1,268,250')
    expect(raw.maxBoxSize).toBe('32')
    expect(raw.objectives).toEqual([
      {
        commodity: 'Carbon',
        scu: '0/523',
        pickup: null,
        pickups: [
          { location: 'Endgame', scu: null },
          { location: 'Patch City', scu: null }
        ],
        destination: 'Starlight Service Station at the L1 Lagrange of Pyro III'
      }
    ])
    // neither the divider ("I") nor the bullet ("D") lowers the sentence's confidence
    expect(raw.confidence['objectives.0.commodity']).toBe(0.979) // the wrapped line is the weaker one
    expect(raw.confidence['objectives.0.scu']).toBe(0.979) // "O/523": the O is the delivered count, never stored

    const fields = normalizeRead(raw, ref, null)
    expect(fields).toMatchObject({ reward: 1268250, maxBoxSize: 32 })
    expect(fields.objectives).toHaveLength(1)
    expect(fields.objectives[0]).toMatchObject({ commodity: 'Carbon', scuTotal: 523, destinationId: idOf('Starlight Service Station') })
    // the amount collected at each place is not on the screen
    expect(fields.objectives[0]!.pickups).toEqual([
      expect.objectContaining({ locationId: idOf('Endgame'), scu: null }),
      expect.objectContaining({ locationId: idOf('Patch City'), scu: null })
    ])
    expect(fields.uncertain).toEqual([])
  })

  it("reads the game's location placeholder as the Nyx Gateway (Pyro), an assumed substitution that is not amber", () => {
    // synthetic lines in the owner's layout, with the placeholders the game shows ("Locationname", "location.")
    const lines = JSON.parse(readFileSync(resolve(__dirname, '../../fixtures/ocr/synthetic-location-placeholder.lines.json'), 'utf8')) as OcrLine[]
    const raw = parseOcrLines(lines)
    expect(raw.title).toBe('Locationname, Gaslight > Starlight Service Station | Senior - L')
    expect(raw.objectives).toEqual([
      {
        commodity: 'Carbon',
        scu: '0/543',
        pickup: null,
        pickups: [
          { location: 'location', scu: null },
          { location: 'Gaslight', scu: null }
        ],
        destination: 'Starlight Service Station at the L1 Lagrange of Pyro III'
      }
    ])

    const fields = normalizeRead(raw, ref, null)
    expect(fields.title).toBe('Locationname, Gaslight > Starlight Service Station | Senior - L')
    expect(fields.objectives[0]).toMatchObject({ commodity: 'Carbon', scuTotal: 543, destinationId: idOf('Starlight Service Station') })
    expect(fields.objectives[0]!.pickups).toEqual([
      { locationId: idOf('Nyx Gateway (Pyro)'), rawLocation: 'location', scu: null, assumed: 'game-placeholder' },
      { locationId: idOf('Gaslight'), rawLocation: 'Gaslight', scu: null }
    ])
    expect(fields.uncertain).toEqual([])
    expect(readNotes(fields)).toEqual([])
  })

  it('a lone vertical bar is a panel divider: dropped, and never joined with the line after it', () => {
    const raw = parseOcrLines([
      line('Reward 1,000', 20),
      line('I', 60, 20, 0.96, 8),
      line('D', 63, 46, 0.5, 14),
      line('Deliver 0/64 SCU of Agricium to Seraphim Station', 60, 70, 0.98)
    ])
    expect(raw.objectives).toEqual([{ commodity: 'Agricium', scu: '0/64', pickup: null, pickups: [], destination: 'Seraphim Station' }])
    expect(raw.confidence['objectives.0.destination']).toBe(0.98)
    // the rule and the bullet read inside the sentence's own box
    const inline = parseOcrLines([line('Reward 1,000', 20), line('I D Deliver 0/64 SCU of Agricium to Seraphim Station', 60)])
    expect(inline.objectives.map((o) => [o.commodity, o.scu, o.destination])).toEqual([['Agricium', '0/64', 'Seraphim Station']])
  })

  it('a lone bullet before Deliver or Collect is dropped, as its own box or inside the line', () => {
    const raw = parseOcrLines([
      line('Reward 1,000', 20),
      line('0', 64, 20, 0.4, 12),
      line('Collect Agricium from Baijini Point', 60, 40, 0.98),
      line('D Deliver 0/64 SCU of Agricium to Seraphim Station', 100, 20, 0.96)
    ])
    expect(raw.objectives).toEqual([{ commodity: 'Agricium', scu: '0/64', pickup: null, pickups: [{ location: 'Baijini Point', scu: null }], destination: 'Seraphim Station' }])
    expect(raw.confidence['objectives.0.pickups.0.location']).toBe(0.98)
  })

  it('a complete title is never joined with the line below it in its column', () => {
    const below = (text: string) => parseOcrLines([line('Endgame > Ruin Station | Senior - L', 20, 40, 0.97, 400), line(text, 46), line('Contracted By', 120), line('Red Wind', 120, 400)]).title
    expect(below('[200-4,000 Rep]')).toBe('Endgame > Ruin Station | Senior - L')
    expect(below('Reward 1,000')).toBe('Endgame > Ruin Station | Senior - L')
    expect(below('Red Wind needs a hand')).toBe('Endgame > Ruin Station | Senior - L')
    // a title cut on a separator, or a second line ending in the rep tag, is joined
    expect(parseOcrLines([line('Endgame, Gaslight >', 20), line('Ruin Station | Senior - L', 46), line('Reward 1,000', 120)]).title).toBe('Endgame, Gaslight > Ruin Station | Senior - L')
    expect(parseOcrLines([line('Endgame, Gaslight > Ruin', 20), line('Station | Senior - L [200-4,000 Rep]', 46), line('Reward 1,000', 120)]).title).toBe(
      'Endgame, Gaslight > Ruin Station | Senior - L'
    )
  })

  it('a title cut short is unconfident; the rep tag and the tab bar are never the title', () => {
    const cut = parseOcrLines([line("Stanton Gateway, Rat's Nest >", 20), line('Reward 1,000', 80)])
    expect(cut.title).toBe("Stanton Gateway, Rat's Nest >")
    expect(cut.confidence.title).toBeLessThanOrEqual(0.5)
    expect(normalizeRead(cut, ref, null).uncertain).toContain('title')

    const tabs = parseOcrLines([
      line('OFFERS ACCEPTED (0/10) HISTORY BEACONS', 0),
      line('Endgame > Ruin Station | Senior - L', 40, 40, 0.97, 400),
      line('[200-4,000 Rep]', 66),
      line('Reward 1,000', 120)
    ])
    expect(tabs.title).toBe('Endgame > Ruin Station | Senior - L')
    expect(tabs.confidence.title).toBe(0.97)
  })
})
