// The MFD layout's rules (spec 2026-12-20, owner's Role MFD v2): roles and pages, which R key holds which action in
// each view, what the console owns, EJECT / EXIT never on the MFD, the master caution and quantum aligning in SCM.
import { describe, expect, it } from 'vitest'
import { initialLogFlight } from '@core/log/flightLog'
import {
  cautionFor,
  CONSOLE_OWNS,
  MFD_ROLES,
  mfdControls,
  PAGE_KEYS,
  quantumNeedsNav,
  rightKeys,
  ROLE_PAGES,
  roleOnContext,
  type MfdView,
  type RAction
} from '@core/flight/mfdModel'
import type { ShipFrame } from '@shared/telemetry'

const VIEWS: MfdView[] = ['tablet-a', 'tablet-b', 'phone-mfd', 'phone-console']
const id = (a: RAction | undefined): string | null => (a?.kind === 'control' ? a.id : a ? a.kind : null)

describe('roles and pages', () => {
  it('every role has five pages and L5 is STATUS in every role', () => {
    for (const r of MFD_ROLES) {
      expect(ROLE_PAGES[r]).toHaveLength(5)
      expect(ROLE_PAGES[r][4]).toBe(r === 'foot' ? 'fstatus' : 'status')
    }
  })

  it('an action keeps its slot on every page where it appears', () => {
    const slotOf = new Map<string, string>()
    for (const keys of Object.values(PAGE_KEYS))
      for (const [slot, a] of Object.entries(keys)) {
        if (a?.kind !== 'control') continue
        const seen = slotOf.get(a.id)
        if (seen) expect(`${a.id} ${slot}`).toBe(`${a.id} ${seen}`)
        else slotOf.set(a.id, slot)
      }
    expect(slotOf.get('mode')).toBe('R5')
    expect(slotOf.get('gear')).toBe('R5')
    expect(slotOf.get('engage')).toBe('R5')
  })
})

describe('right keys per view', () => {
  it('EJECT and EXIT are on no MFD key in any view', () => {
    for (const v of VIEWS) {
      const all = mfdControls(v)
      expect(all.has('eject')).toBe(false)
      expect(all.has('exit')).toBe(false)
    }
  })

  it('in MFD + CONSOLE the console actions leave the MFD (dark keys, no duplicates)', () => {
    for (const c of CONSOLE_OWNS) expect(mfdControls('tablet-a').has(c)).toBe(false)
    expect(rightKeys('land', 'tablet-a', null)).toEqual({})
    expect(Object.keys(rightKeys('shields', 'tablet-a', null))).toEqual(['R4'])
    expect(id(rightKeys('flight', 'tablet-a', null).R5)).toBeNull()
  })

  it('MFD alone and the phone carry the console actions on the keys', () => {
    for (const v of ['tablet-b', 'phone-mfd'] as const) {
      expect(id(rightKeys('land', v, null).R5)).toBe('gear')
      expect(id(rightKeys('power', v, null).R4)).toBe('fltready')
      expect(id(rightKeys('flight', v, null).R5)).toBe('mode')
    }
  })

  it('EMOTES: R1–R4 open a group, then R1–R5 send its five emotes', () => {
    expect(Object.values(rightKeys('emotes', 'tablet-a', null)).map((a) => a?.kind)).toEqual(['group', 'group', 'group', 'group'])
    expect(Object.values(rightKeys('emotes', 'tablet-a', 1)).map(id)).toEqual(['agree', 'disagree', 'come', 'wait', 'point'])
  })

  it('FUEL has no actions; STATUS has ACK on R5', () => {
    expect(rightKeys('fuel', 'tablet-b', null)).toEqual({})
    expect(id(rightKeys('status', 'tablet-b', null).R5)).toBe('ack')
  })
})

describe('master caution', () => {
  const hit = { id: 'hit', label: 'HIT', level: 'major' as const }
  const cool = { id: 'cool', label: 'COOL', level: 'minor' as const }

  it('nothing lit: none; major wins over minor', () => {
    expect(cautionFor([], null)).toBeNull()
    expect(cautionFor([cool, hit], null)).toMatchObject({ level: 'major', label: 'HIT' })
  })

  it('acknowledged stays quiet until another warning lights', () => {
    const c = cautionFor([cool], null)!
    expect(cautionFor([cool], c.key)).toBeNull()
    expect(cautionFor([cool, hit], c.key)).toMatchObject({ label: 'HIT' })
  })
})

describe('seat and role', () => {
  it('leaving the seat shows ON FOOT; sitting returns to the last ship role, else PILOT', () => {
    expect(roleOnContext('foot', 'systems')).toBe('foot')
    expect(roleOnContext('ship', 'systems')).toBe('systems')
    expect(roleOnContext('ship', null)).toBe('pilot')
  })
})

describe('quantum aligning in SCM', () => {
  const ship = (over: Partial<ShipFrame>): ShipFrame => ({ masterMode: 'scm', quantum: { state: 'aligning', spool: 0, calibration: 0, destination: 'EVERUS', etaSeconds: null }, ...over }) as ShipFrame
  const log = initialLogFlight()

  it('aligning or a destination while in SCM needs NAV', () => {
    expect(quantumNeedsNav(ship({}), log)).toBe(true)
    expect(quantumNeedsNav(ship({ quantum: { state: 'idle', spool: 0, calibration: 0, destination: 'X', etaSeconds: null } }), log)).toBe(true)
  })

  it('in NAV, travelling, with no destination or no ship: nothing to say', () => {
    expect(quantumNeedsNav(ship({ masterMode: 'nav' }), log)).toBe(false)
    expect(quantumNeedsNav(ship({ quantum: { state: 'traveling', spool: 1, calibration: 1, destination: 'X', etaSeconds: 9 } }), log)).toBe(false)
    expect(quantumNeedsNav(ship({ quantum: { state: 'idle', spool: 0, calibration: 0, destination: null, etaSeconds: null } }), log)).toBe(false)
    expect(quantumNeedsNav(null, log)).toBe(false)
  })
})
