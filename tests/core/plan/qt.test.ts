// Polish 3 QT: per-leg quantum travel time. Duration ≈ fixed overhead + distance x seconds per Gm, fitted per ship
// from the owner's own jumps (robust: Theil–Sen), the default until at least 5 jumps; a gateway adds a fixed
// traversal. Synthetic data only.
import { describe, expect, it } from 'vitest'
import type { Location } from '@core/data/reference'
import { fitQt, QT_MIN_SAMPLES, qtFor, qtLeg, qtSeconds, qtText, shipForVehicle, type QtDefaults, type QtSample, type QtView } from '@core/plan/qt'

const GM = 1e9
const DEFAULTS: QtDefaults = { overheadS: 130, sPerGm: 2.9, gatewayS: 120 }
const loc = (id: string, system: Location['system'], x: number, over: Partial<Location> = {}): Location => ({
  id,
  name: id,
  system,
  pos: { x, y: 0, z: 0 },
  body: null,
  maxContainerSize: 32,
  hasElevator: true,
  isCity: false,
  isGateway: false,
  aliases: [],
  ...over
})
const LOCS: Location[] = [
  loc('a', 'pyro', 0),
  loc('b', 'pyro', 52 * GM),
  loc('c', 'stanton', 10 * GM),
  loc('nopos', 'pyro', 0, { pos: null }),
  loc('stanton-gw', 'pyro', -30 * GM, { name: 'Stanton Gateway (Pyro)', isGateway: true }),
  loc('pyro-gw', 'stanton', 40 * GM, { name: 'Pyro Gateway (Stanton)', isGateway: true })
]
const byId = (id: string): Location => LOCS.find((l) => l.id === id)!
const sample = (gm: number, s: number, k = 0): QtSample => ({ at: `2026-11-27T01:${String(k).padStart(2, '0')}:00.000Z`, gm, s })

describe('fitQt (robust, Theil–Sen)', () => {
  it('recovers overhead and seconds per Gm from clean jumps', () => {
    const jumps = [10, 20, 35, 50, 80, 100].map((gm, k) => sample(gm, 100 + 3 * gm, k))
    const fit = fitQt(jumps, DEFAULTS)
    expect(fit.overheadS).toBeCloseTo(100, 6)
    expect(fit.sPerGm).toBeCloseTo(3, 6)
  })

  it('a few wild jumps (a stray arrival, a wrong place) do not pull it', () => {
    const clean = [10, 20, 35, 50, 60, 70, 80, 100].map((gm, k) => sample(gm, 100 + 3 * gm, k))
    const wild = [sample(73, 48, 30), sample(41, 550, 31)]
    const fit = fitQt([...clean, ...wild], DEFAULTS)
    expect(fit.overheadS).toBeGreaterThan(80)
    expect(fit.overheadS).toBeLessThan(120)
    expect(fit.sPerGm).toBeGreaterThan(2.5)
    expect(fit.sPerGm).toBeLessThan(3.5)
  })

  it('jumps all of one length keep the default speed and fit only the overhead', () => {
    const fit = fitQt([1, 2, 3, 4, 5].map((k) => sample(52, 300, k)), DEFAULTS)
    expect(fit.speedLearned).toBe(false)
    expect(fit.sPerGm).toBe(DEFAULTS.sPerGm)
    expect(fit.overheadS).toBeCloseTo(300 - 52 * DEFAULTS.sPerGm, 6)
  })

  it('never fits a negative overhead or speed', () => {
    const fit = fitQt([10, 20, 30, 40, 50].map((gm, k) => sample(gm, 400 - 5 * gm, k)), DEFAULTS)
    expect(fit.sPerGm).toBeGreaterThanOrEqual(0)
    expect(fit.overheadS).toBeGreaterThanOrEqual(0)
  })

  it('fix round 1 (I1): one outlier among 5 clustered jumps no longer collapses the speed', () => {
    // two clusters (20-22 Gm, 50-51 Gm) and one wild jump: the near pairs inside a cluster do not vote
    const jumps = [sample(20, 180, 1), sample(21, 400, 2), sample(22, 170, 3), sample(50, 260, 4), sample(51, 250, 5)]
    const fit = fitQt(jumps, DEFAULTS)
    expect(fit.speedLearned).toBe(true)
    expect(fit.sPerGm).toBeCloseTo((2.2581 + 2.6667) / 2, 2)
    expect(fit.overheadS).toBeGreaterThan(100)
    expect(fit.overheadS).toBeLessThan(160)
  })

  it('bunched lengths (fewer than 3 pairs at least 10 Gm apart) learn only the overhead', () => {
    const fit = fitQt([sample(30, 200, 1), sample(32, 210, 2), sample(35, 190, 3), sample(41, 230, 4), sample(38, 220, 5)], DEFAULTS)
    expect(fit.speedLearned).toBe(false)
    expect(fit.sPerGm).toBe(DEFAULTS.sPerGm)
    // the median of what each jump leaves after the default speed (the 41 Gm jump's)
    expect(fit.overheadS).toBeCloseTo(230 - 41 * DEFAULTS.sPerGm, 6)
  })

  it('a speed outside 0.3x-3x the default is not learned', () => {
    const steep = [10, 30, 50, 70, 90].map((gm, k) => sample(gm, 50 + 20 * gm, k))
    expect(fitQt(steep, DEFAULTS)).toMatchObject({ speedLearned: false, sPerGm: DEFAULTS.sPerGm })
    const flat = [10, 30, 50, 70, 90].map((gm, k) => sample(gm, 200 + 0.1 * gm, k))
    expect(fitQt(flat, DEFAULTS)).toMatchObject({ speedLearned: false, sPerGm: DEFAULTS.sPerGm })
  })
})

describe('qtFor: the default below 5 jumps, the ship’s own fit from 5', () => {
  const view = (samples: number, speedLearned = true): QtView => ({
    defaults: DEFAULTS,
    ships: { 'Drake Ironclad': { overheadS: 180, sPerGm: speedLearned ? 1.5 : DEFAULTS.sPerGm, samples, speedLearned } }
  })

  it('uses the default for a ship with fewer than 5 learned jumps, or none, or no ship', () => {
    expect(QT_MIN_SAMPLES).toBe(5)
    expect(qtFor(view(4), 'Drake Ironclad')).toEqual({ overheadS: 130, sPerGm: 2.9, gatewayS: 120, learned: false })
    expect(qtFor(view(9), 'MISC Hull C')).toMatchObject({ overheadS: 130, learned: false })
    expect(qtFor(view(9), null)).toMatchObject({ overheadS: 130, learned: false })
  })

  it('uses the learned fit from 5 jumps on', () => {
    expect(qtFor(view(5), 'Drake Ironclad')).toEqual({ overheadS: 180, sPerGm: 1.5, gatewayS: 120, learned: true })
  })

  it('only the overhead learned: its overhead with the default speed, still shown as not learned (amber)', () => {
    expect(qtFor(view(8, false), 'Drake Ironclad')).toEqual({ overheadS: 180, sPerGm: 2.9, gatewayS: 120, learned: false })
  })
})

describe('qtLeg and qtSeconds', () => {
  it('one jump inside a system', () => {
    expect(qtLeg(byId('a'), byId('b'), LOCS)).toEqual({ jumpsGm: [52], gateways: 0 })
    expect(qtSeconds({ jumpsGm: [52], gateways: 0 }, DEFAULTS)).toBeCloseTo(130 + 52 * 2.9, 6)
  })

  it('between systems: a jump to the gateway, the gateway traversal, a jump from the other gateway', () => {
    const leg = qtLeg(byId('a'), byId('c'), LOCS)!
    expect(leg.gateways).toBe(1)
    expect(leg.jumpsGm.map((g) => Math.round(g))).toEqual([30, 30])
    // the gateway add-on: two jumps' overheads plus its fixed traversal
    expect(qtSeconds(leg, DEFAULTS)).toBeCloseTo(2 * 130 + 60 * 2.9 + 120, 6)
  })

  it('no estimate without both places on the map, without a start, or for the same place', () => {
    expect(qtLeg(null, byId('b'), LOCS)).toBeNull()
    expect(qtLeg(byId('nopos'), byId('b'), LOCS)).toBeNull()
    expect(qtLeg(byId('a'), byId('a'), LOCS)).toBeNull()
  })

  it('no gateway between two systems: no estimate', () => {
    expect(qtLeg(byId('a'), byId('c'), LOCS.filter((l) => !l.isGateway))).toBeNull()
  })
})

describe('qtText', () => {
  it('rounds to whole minutes; under a minute reads < 1 MIN', () => {
    expect(qtText(185)).toBe('3 MIN')
    expect(qtText(2460)).toBe('41 MIN')
    expect(qtText(59)).toBe('< 1 MIN')
    expect(qtText(90)).toBe('2 MIN')
  })
})

describe('shipForVehicle: the Game.log vehicle class to a BCA ship', () => {
  const ships = ['Drake Ironclad', 'Drake Ironclad Assault', 'Crusader C2 Hercules Starlifter', 'Crusader M2 Hercules Starlifter', 'MISC Hull C', 'RSI Hermes', 'MISC Starlancer MAX'].map(
    (name) => ({ name, scu: 1, containerSizes: [] })
  )

  it('matches the model words, the fewest extra words winning', () => {
    expect(shipForVehicle('DRAK_Ironclad', ships)).toBe('Drake Ironclad')
    expect(shipForVehicle('CRUS_Starlifter_C2', ships)).toBe('Crusader C2 Hercules Starlifter')
    expect(shipForVehicle('MISC_Hull_C', ships)).toBe('MISC Hull C')
    expect(shipForVehicle('RSI_Hermes', ships)).toBe('RSI Hermes')
    expect(shipForVehicle('MISC_Starlancer_Max', ships)).toBe('MISC Starlancer MAX')
  })

  it('an unknown vehicle maps to no ship', () => {
    expect(shipForVehicle('ANVL_Carrack', ships)).toBeNull()
  })
})
