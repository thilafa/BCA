import { describe, expect, it } from 'vitest'
import { emptyState } from '@core/model/types'
import type { AppState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { PublicSettings } from '@shared/protocol'
import { guideSteps, isFresh, shouldAutoOpen } from '../../src/client/guide/guideModel'
import { EXPLAINERS, GUIDE } from '../../src/client/guide/guideText'
import { HELP } from '../../src/client/help/helpText'

const SETTINGS: PublicSettings = {
  logPath: null,
  channel: 'LIVE',
  costs: { ...DEFAULT_COSTS },
  lanEnabled: false,
  lanHttps: true,
  lanPort: 4787,
  capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: true },
  reader: { provider: 'ocr', claudeModel: 'm', claudeWorkspaceIdSet: false, openaiModel: null },
  logConfirm: 'ask',
  guideShown: false
}
const CROP = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }
const withContract = (): AppState => ({ ...emptyState(), contracts: { c1: {} as never } })
const withHistory = (): AppState => ({ ...emptyState(), history: [{} as never] })

describe('guideSteps', () => {
  it('lists the four steps in order with pcOnly flags and targets', () => {
    const steps = guideSteps(emptyState(), SETTINGS, null)
    expect(steps.map((s) => s.id)).toEqual(['ship', 'log', 'scan', 'contract'])
    expect(steps.map((s) => s.pcOnly)).toEqual([false, true, true, false])
    expect(steps.map((s) => s.target)).toEqual([
      { screen: 'settings', section: 'SHIP' },
      { screen: 'settings', section: 'LOG' },
      { screen: 'settings', section: 'CAPTURE' },
      { screen: 'manifest' }
    ])
    expect(steps.every((s) => !s.done && s.value === null)).toBe(true)
  })

  it('ship: done with a ship name', () => {
    const [ship] = guideSteps({ ...emptyState(), shipName: 'C2 Hercules' }, SETTINGS, null)
    expect(ship).toMatchObject({ done: true, value: 'C2 Hercules' })
  })

  it('log: done only when connected, value is the channel', () => {
    const state = emptyState()
    expect(guideSteps(state, SETTINGS, undefined)[1]).toMatchObject({ done: false, value: null })
    expect(guideSteps(state, SETTINGS, { connected: false, path: null })[1].done).toBe(false)
    expect(guideSteps(state, SETTINGS, { connected: true, path: 'x' })[1]).toMatchObject({ done: true, value: 'LIVE' })
  })

  it('scan: done when a crop is set; value stays null', () => {
    const s = guideSteps(emptyState(), { ...SETTINGS, capture: { ...SETTINGS.capture, crop: CROP } }, null)[2]
    expect(s).toMatchObject({ done: true, value: null })
  })

  it('contract: done with a contract or a history run', () => {
    expect(guideSteps(withContract(), SETTINGS, null)[3].done).toBe(true)
    expect(guideSteps(withHistory(), SETTINGS, null)[3].done).toBe(true)
    expect(guideSteps(emptyState(), SETTINGS, null)[3].done).toBe(false)
  })
})

describe('isFresh / shouldAutoOpen', () => {
  it('is fresh only with no ship, contract or history', () => {
    expect(isFresh(emptyState())).toBe(true)
    expect(isFresh({ ...emptyState(), shipName: 'X' })).toBe(false)
    expect(isFresh(withContract())).toBe(false)
    expect(isFresh(withHistory())).toBe(false)
  })

  it('auto-opens only for fresh state with the guide not shown', () => {
    expect(shouldAutoOpen(null, SETTINGS)).toBe(false)
    expect(shouldAutoOpen(emptyState(), null)).toBe(false)
    expect(shouldAutoOpen(emptyState(), { ...SETTINGS, guideShown: true })).toBe(false)
    expect(shouldAutoOpen(emptyState(), SETTINGS)).toBe(true)
    expect(shouldAutoOpen({ ...emptyState(), shipName: 'X' }, SETTINGS)).toBe(false)
  })
})

describe('guide copy', () => {
  it('formats the count and interpolates the hotkey', () => {
    expect(GUIDE.done(2, 4)).toBe('2 OF 4 DONE')
    expect(GUIDE.steps.contract.text('Ctrl+Shift+F9')).toContain('Ctrl+Shift+F9')
  })

  it('explainer terms all exist in the help catalog', () => {
    for (const e of Object.values(EXPLAINERS)) for (const t of e.terms) expect(Object.keys(HELP)).toContain(t.help)
  })

  it('never says tablet or optional', () => {
    const copy = JSON.stringify([GUIDE, EXPLAINERS, ...Object.values(GUIDE.steps).map((s) => s.text('K'))])
    expect(copy).not.toMatch(/tablet|optional/i)
  })
})
