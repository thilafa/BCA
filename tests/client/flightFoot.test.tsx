// Slice 5: the on-foot screen. Health, Body and Outside are written from each frame (an unavailable reading shows
// `—`, never a number); the 6×2 matrix draws the cells footCells derives; the emotes send like the slice 4 requests.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { initialLogFlight } from '@core/log/flightLog'
import { CONTROL_IDS, FOOT_CELL_IDS, type ActorView, type ControlId, type FlightActions, type HudFrame, type LogFlightState } from '@shared/telemetry'
import { useBca } from '../../src/client/BcaProvider'
import { FootView } from '../../src/client/components/flight/FootView'
import css from '../../src/client/flight.css?raw'
import { bcaApi, fakeTelemetry } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const fullActor = (over: Partial<ActorView> = {}): ActorView => ({
  locomotion: 'onFoot',
  health: 0.92,
  oxygen: 1,
  hunger: 0.71,
  thirst: 0.24,
  bodyTemperature: 36.84,
  heartRate: 78,
  intoxication: 0,
  wallet: 1284500,
  crimeStat: 0,
  outside: { temperature: 22.2, radiation: 0, breathable: true, gravity: 0.98, pressure: 1.01 },
  jurisdiction: 'Hurston Dynamics',
  place: null,
  crewRole: null,
  armistice: true,
  ...over
})
const frameOf = (actor: ActorView | null): HudFrame => ({ ship: null, actor })
const ALL_ON: FlightActions = { allowed: true, available: [...CONTROL_IDS], pending: [] }

function setup(frame: HudFrame | null, { actions = ALL_ON, log = initialLogFlight() }: { actions?: FlightActions; log?: LogFlightState } = {}) {
  const flightAction = vi.fn().mockResolvedValue({ ok: true })
  const telemetry = fakeTelemetry(frame)
  const flight = { telemetry: { state: 'connected' as const, port: 2942, build: null, changed: [], error: null }, passphrase: { source: 'profile' as const, profileMiss: null, unreadable: false }, log, speeds: null, actions }
  vi.mocked(useBca).mockReturnValue(bcaApi({ telemetry, flight, flightAction }))
  return { flightAction, telemetry }
}

/** the reading of a window: its text without the unit */
const value = (testId: string): string => screen.getByTestId(testId).childNodes[0]!.textContent ?? ''
const meterValue = (testId: string): string => screen.getByTestId(testId).querySelector('.win')!.textContent ?? ''
const lit = (testId: string): number => screen.getByTestId(testId).querySelectorAll('.track i.on').length
const cell = (id: string): HTMLElement => document.querySelector<HTMLElement>(`.matrix.m6 .cell[data-id="${id}"]`)!
const ringLit = (): number => document.querySelectorAll('[data-testid="hp-ring"] line.s-ink').length
const emote = (label: string): HTMLButtonElement => screen.getByRole('button', { name: label })
const settle = () => act(async () => undefined)

beforeEach(() => vi.mocked(useBca).mockReset())

describe('on-foot readings', () => {
  it('a full actor fills Health, Body and Outside', () => {
    setup(frameOf(fullActor()))
    render(<FootView />)
    expect(value('hp-value')).toBe('92')
    expect(ringLit()).toBe(37)
    expect(value('bpm-value')).toBe('78')
    expect(meterValue('m-o2')).toBe('100%')
    expect(lit('m-o2')).toBe(10)
    expect(meterValue('m-food')).toBe('71%')
    expect(meterValue('m-water')).toBe('24%')
    // the slice 2 colour levels: water under 25 % is low
    expect(screen.getByTestId('m-water').dataset.level).toBe('low')
    expect(meterValue('m-sob')).toBe('100%')
    expect(value('ro-btemp')).toBe('36.8')
    expect(value('ro-wallet')).toBe('1 284 500')
    expect(value('ro-otemp')).toBe('22')
    expect(value('ro-grav')).toBe('1.0')
    expect(value('ro-press')).toBe('1.0')
    expect(value('ro-rad')).toBe('0.0')
    expect(value('ro-air')).toBe('BREATHABLE')
    expect(value('ro-juris')).toBe('Hurston Dynamics')
  })

  it('later frames rewrite the windows; not breathable reads NOT BREATHABLE', () => {
    const { telemetry } = setup(frameOf(fullActor()))
    render(<FootView />)
    act(() => telemetry.push(frameOf(fullActor({ health: 0.5, heartRate: 120, outside: { temperature: -3.6, radiation: 1.24, breathable: false, gravity: 0.16, pressure: 0 } }))))
    expect(value('hp-value')).toBe('50')
    expect(ringLit()).toBe(20)
    expect(value('bpm-value')).toBe('120')
    expect(value('ro-otemp')).toBe('-4')
    expect(value('ro-rad')).toBe('1.2')
    expect(value('ro-air')).toBe('NOT BREATHABLE')
  })

  it('a wallet of ten million or more steps down to the base size, so it stays on one line in its window', () => {
    const { telemetry } = setup(frameOf(fullActor()))
    render(<FootView />)
    expect(screen.getByTestId('ro-wallet')).not.toHaveClass('long')
    act(() => telemetry.push(frameOf(fullActor({ wallet: 12_345_678 }))))
    expect(value('ro-wallet')).toBe('12 345 678')
    expect(screen.getByTestId('ro-wallet')).toHaveClass('long')
    act(() => telemetry.push(frameOf(fullActor())))
    expect(screen.getByTestId('ro-wallet')).not.toHaveClass('long')
    expect(css).toMatch(/\.flight \.pn\.fill \.rowin\.two \.win \{[^}]*white-space: nowrap/)
    expect(css).toMatch(/\.flight \.pn\.fill \.rowin\.two \.win\.long \{[^}]*font-size: 19px/)
  })

  it('without an actor every window reads — and no meter or ring segment is lit', () => {
    setup(frameOf(null))
    render(<FootView />)
    for (const id of ['hp-value', 'bpm-value', 'ro-btemp', 'ro-wallet', 'ro-otemp', 'ro-grav', 'ro-press', 'ro-rad', 'ro-air', 'ro-juris']) expect(value(id)).toBe('—')
    for (const id of ['m-o2', 'm-food', 'm-water', 'm-sob']) {
      expect(meterValue(id)).toBe('—')
      expect(lit(id)).toBe(0)
    }
    expect(ringLit()).toBe(0)
  })

  it('an actor that goes away clears the windows', () => {
    const { telemetry } = setup(frameOf(fullActor()))
    render(<FootView />)
    act(() => telemetry.push(null))
    expect(value('hp-value')).toBe('—')
    expect(value('ro-wallet')).toBe('—')
    expect(meterValue('m-o2')).toBe('—')
  })

  it('out-of-range ratios are clamped and never NaN: sobriety from intoxication > 1, negative food', () => {
    setup(frameOf(fullActor({ intoxication: 1.7, hunger: -0.2, oxygen: Number.NaN, health: 1.4 })))
    render(<FootView />)
    expect(meterValue('m-sob')).toBe('0%')
    expect(lit('m-sob')).toBe(0)
    expect(meterValue('m-food')).toBe('0%')
    expect(meterValue('m-o2')).toBe('—')
    expect(screen.getByTestId('m-o2')).toHaveClass('na')
    expect(value('hp-value')).toBe('100')
    expect(ringLit()).toBe(40)
    expect(document.body.textContent).not.toContain('NaN')
  })

  it('the pulse runs at the heart rate, and stops when it is unknown', () => {
    const { telemetry } = setup(frameOf(fullActor({ heartRate: 60 })))
    render(<FootView />)
    const pulse = screen.getByTestId('pulse')
    expect(pulse.style.getPropertyValue('--beat')).toBe('1s')
    expect(pulse).not.toHaveClass('na')
    act(() => telemetry.push(frameOf(fullActor({ heartRate: null }))))
    expect(pulse).toHaveClass('na')
    act(() => telemetry.push(frameOf(null)))
    expect(pulse).toHaveClass('na')
    expect(value('bpm-value')).toBe('—')
  })

  it('a negative or non-finite heart rate is unknown: `—` and a still pulse', () => {
    const { telemetry } = setup(frameOf(fullActor({ heartRate: -12 })))
    render(<FootView />)
    const pulse = screen.getByTestId('pulse')
    expect(value('bpm-value')).toBe('—')
    expect(pulse).toHaveClass('na')
    expect(pulse.querySelector('.win')).toHaveClass('na')
    act(() => telemetry.push(frameOf(fullActor({ heartRate: Number.POSITIVE_INFINITY }))))
    expect(value('bpm-value')).toBe('—')
    expect(pulse).toHaveClass('na')
  })

  it('without a heart rate the pulse trace is dimmed like other unknown scales (R33)', () => {
    const body = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const rule = [...body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find((m) => m[1]!.split(',').map((x) => x.trim()).includes('.flight .pulse.na .beat') && /opacity\s*:/.test(m[2]!))
    expect(rule?.[2]).toMatch(/opacity\s*:\s*0\.35/)
  })

  it('the pulse trace and the bpm thump stand still without a heart rate and under reduced motion', () => {
    const body = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const still = (s: string) => [...s.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /animation\s*:\s*none/.test(m[2]!)).flatMap((m) => m[1]!.split(',').map((x) => x.trim()))
    expect(still(body)).toEqual(expect.arrayContaining(['.flight .pulse.na .beat', '.flight .pulse.na .bpm']))
    const at = body.indexOf('@media (prefers-reduced-motion: reduce)')
    expect(still(body.slice(at))).toEqual(expect.arrayContaining(['.flight .beat', '.flight .bpm']))
  })

  it('jurisdiction falls back to the log (LIVE sends no location)', () => {
    setup(frameOf(fullActor({ jurisdiction: null })), { log: { ...initialLogFlight(), jurisdiction: 'Rough & Ready' } })
    render(<FootView />)
    expect(value('ro-juris')).toBe('Rough & Ready')
  })
})

describe('on-foot matrix', () => {
  it('draws the twelve cells in order with the state footCells derives', () => {
    setup(frameOf(fullActor({ thirst: 0.05, intoxication: 0.6 })))
    render(<FootView />)
    const ids = Array.from(document.querySelectorAll<HTMLElement>('.matrix.m6 .cell')).map((c) => c.dataset.id)
    expect(ids).toEqual([...FOOT_CELL_IDS])
    expect(cell('eva').dataset.state).toBe('off')
    expect(cell('armistice').dataset.state).toBe('on')
    expect(cell('armistice')).toHaveClass('info')
    expect(cell('thirsty').dataset.state).toBe('major')
    expect(cell('thirsty')).toHaveClass('major')
    expect(cell('drunk').dataset.state).toBe('minor')
    expect(cell('drunk')).toHaveClass('minor')
    expect(cell('downed').dataset.state).toBe('na')
    expect(cell('noAir')).toHaveTextContent('NO AIR')
  })

  it('without an actor the telemetry cells are na', () => {
    setup(frameOf(null))
    render(<FootView />)
    for (const id of ['eva', 'noAir', 'radiation', 'tooHot', 'lowOxygen', 'hungry', 'wanted']) expect(cell(id).dataset.state).toBe('na')
  })

  it('a warning lit at mount does not flash; one that lights later flashes once; a status cell blooms', () => {
    const { telemetry } = setup(frameOf(fullActor({ thirst: 0.05, armistice: false })))
    render(<FootView />)
    expect(cell('thirsty')).not.toHaveClass('flash')
    act(() => telemetry.push(frameOf(fullActor({ thirst: 0.05, hunger: 0.2, armistice: true }))))
    expect(cell('hungry')).toHaveClass('flash')
    expect(cell('thirsty')).not.toHaveClass('flash')
    expect(cell('armistice')).toHaveClass('bloom')
    // minor → major is no new alarm
    act(() => telemetry.push(frameOf(fullActor({ thirst: 0.05, hunger: 0.05, armistice: true }))))
    expect(cell('hungry')).not.toHaveClass('flash')
  })
})

describe('emotes', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('twenty buttons in four groups, in the spec order', () => {
    setup(frameOf(fullActor()))
    render(<FootView />)
    const groups = Array.from(document.querySelectorAll('.egrp')).map((g) => [g.querySelector('small')!.textContent, Array.from(g.querySelectorAll('button')).map((b) => b.getAttribute('aria-label'))])
    expect(groups).toEqual([
      ['GREETINGS', ['WAVE', 'GREET', 'SALUTE', 'BOW', 'WHISTLE']],
      ['SIGNALS', ['AGREE', 'DISAGREE', 'COME', 'WAIT', 'POINT']],
      ['REACTIONS', ['CHEER', 'CLAP', 'LAUGH', 'CRY', 'GASP']],
      ['FUN', ['DANCE', 'FLEX', 'SIT', 'SLEEP', 'TAUNT']]
    ])
    expect(document.querySelectorAll('.egrp svg.ico')).toHaveLength(20)
  })

  it('allowed and available: WAVE is enabled and sends `wave` once', async () => {
    const { flightAction } = setup(frameOf(fullActor()), { actions: { allowed: true, available: ['wave'], pending: [] } })
    render(<FootView />)
    expect(emote('WAVE')).toBeEnabled()
    // not listed by the game: disabled
    expect(emote('GREET')).toBeDisabled()
    fireEvent.click(emote('WAVE'))
    fireEvent.click(emote('WAVE'))
    await settle()
    expect(flightAction).toHaveBeenCalledTimes(1)
    expect(flightAction.mock.calls[0]![0]).toBe('wave')
  })

  it('the setting off (LIVE, or not allowed): every emote is disabled and sends nothing', async () => {
    const { flightAction } = setup(frameOf(fullActor()), { actions: { allowed: false, available: [...CONTROL_IDS] as ControlId[], pending: [] } })
    render(<FootView />)
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('.egrp button'))
    expect(buttons.every((b) => b.disabled)).toBe(true)
    fireEvent.click(emote('WAVE'))
    await settle()
    expect(flightAction).not.toHaveBeenCalled()
  })

  it('a pending emote reads pend and ignores presses', async () => {
    const { flightAction } = setup(frameOf(fullActor()), { actions: { allowed: true, available: ['wave'], pending: ['wave'] } })
    render(<FootView />)
    expect(emote('WAVE').closest('.req')).toHaveClass('pend')
    fireEvent.click(emote('WAVE'))
    await settle()
    expect(flightAction).not.toHaveBeenCalled()
  })
})
