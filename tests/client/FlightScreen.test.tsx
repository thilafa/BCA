// The FLIGHT tab: its place in the top band, the TLM chip, the subscription, the skin, the SHIP / ON FOOT context
// and the panels it shows with no telemetry.
import { Profiler } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { PublicSettings } from '@shared/protocol'
import type { ActorView, FlightSkin, FlightStatus, HudFrame } from '@shared/telemetry'
import css from '../../src/client/flight.css?raw'
import themeCss from '../../src/client/theme.css?raw'
import { initialLogFlight } from '../../src/core/log/flightLog'
import { useBca } from '../../src/client/BcaProvider'
import { TopBand } from '../../src/client/components/TopBand'
import { FlightScreen, STAGE_H } from '../../src/client/screens/FlightScreen'
import { bcaApi, fakeTelemetry, NO_FLIGHT_ACTIONS, OVERLAY_SETTINGS, shipFrame } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const settings = (skin: FlightSkin = 'keycaps'): PublicSettings => ({
  logPath: null,
  channel: 'LIVE',
  costs: { ...DEFAULT_COSTS },
  lanEnabled: false,
  lanHttps: true,
  lanPort: 4787,
  capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: true, autoScanOnAccept: true, shutterSound: true },
  reader: { provider: 'claude', claudeModel: 'claude-opus-5-5', claudeWorkspaceIdSet: false, openaiModel: null },
  logConfirm: 'ask',
  guideShown: false,
  overlay: OVERLAY_SETTINGS,
  flight: { telemetry: true, allowActions: false, skin, sounds: true }
})

/** a complete on-foot actor (the prototype's demo values) */
const full: ActorView = {
  locomotion: 'onFoot',
  health: 0.92,
  oxygen: 1,
  hunger: 0.71,
  thirst: 0.24,
  bodyTemperature: 36.8,
  heartRate: 78,
  intoxication: 0,
  wallet: 1284500,
  crimeStat: 0,
  outside: { temperature: 22, radiation: 0, breathable: true, gravity: 1, pressure: 1 },
  jurisdiction: 'Hurston Dynamics',
  armistice: true
}
const onFoot: HudFrame = { ship: null, actor: full }
const seated: HudFrame = { ship: shipFrame({ name: null }), actor: { ...full, locomotion: 'seated' } }

function setup(skin: FlightSkin = 'keycaps') {
  const telemetry = fakeTelemetry()
  vi.mocked(useBca).mockReturnValue(bcaApi({ telemetry, settings: settings(skin) }))
  return telemetry
}

const root = (): HTMLElement => document.querySelector<HTMLElement>('.flight')!
const ctxButton = (name: 'SHIP' | 'ON FOOT'): HTMLElement => screen.getByRole('button', { name })

beforeEach(() => vi.mocked(useBca).mockReset())
afterEach(() => vi.useRealTimers())

describe('FLIGHT tab in the top band', () => {
  it('the FLIGHT tab sits between HOLD and SETTINGS', () => {
    const onSelect = vi.fn()
    render(<TopBand active="flight" log={null} ship={null} onSelect={onSelect} />)
    const tabs = within(screen.getByRole('navigation', { name: 'Screens' })).getAllByRole('button')
    expect(tabs.map((t) => t.textContent)).toEqual(['MANIFEST', 'ROUTE', 'HOLD', 'FLIGHT', 'SETTINGS'])
    expect(screen.getByRole('button', { name: 'FLIGHT' })).toHaveAttribute('aria-current', 'page')
    fireEvent.click(screen.getByRole('button', { name: 'FLIGHT' }))
    expect(onSelect).toHaveBeenCalledWith('flight')
  })

  const status = (over: Partial<FlightStatus>): FlightStatus => ({ state: 'off', port: null, build: null, changed: [], error: null, ...over })

  it('TLM chip: absent with telemetry off, green when connected, amber while waiting, red on changed game data', () => {
    const { rerender } = render(<TopBand active="flight" log={null} ship={null} telemetry={null} />)
    expect(screen.queryByTestId('tlm-chip')).toBeNull()
    rerender(<TopBand active="flight" log={null} ship={null} telemetry={status({ state: 'off' })} />)
    expect(screen.queryByTestId('tlm-chip')).toBeNull()
    rerender(<TopBand active="flight" log={null} ship={null} telemetry={status({ state: 'connected', port: 2942 })} />)
    expect(screen.getByTestId('tlm-chip')).toHaveClass('ok')
    expect(screen.getByTestId('tlm-chip')).toHaveAttribute('title', 'TLM · CONNECTED · PORT 2942')
    rerender(<TopBand active="flight" log={null} ship={null} telemetry={status({ state: 'waiting', port: 2942 })} />)
    expect(screen.getByTestId('tlm-chip')).toHaveClass('amber')
    expect(screen.getByTestId('tlm-chip')).toHaveAttribute('title', 'TLM · WAITING FOR THE GAME · PORT 2942')
    rerender(<TopBand active="flight" log={null} ship={null} telemetry={status({ state: 'schema-mismatch', changed: ['ShipInfo'] })} />)
    expect(screen.getByTestId('tlm-chip')).toHaveClass('bad')
    rerender(<TopBand active="flight" log={null} ship={null} telemetry={status({ state: 'error', error: 'NO ANSWER' })} />)
    expect(screen.getByTestId('tlm-chip')).toHaveClass('bad')
    expect(screen.getByTestId('tlm-chip')).toHaveTextContent('TLM')
  })
})

describe('FlightScreen', () => {
  it('opening the tab subscribes and leaving it unsubscribes', () => {
    const telemetry = setup()
    const { unmount } = render(<FlightScreen />)
    expect(telemetry.subscribes).toBe(1)
    expect(telemetry.holders).toBe(1)
    unmount()
    expect(telemetry.unsubscribes).toBe(1)
    expect(telemetry.holders).toBe(0)
  })

  it('skin follows the setting', () => {
    setup('tiles')
    const { unmount } = render(<FlightScreen />)
    expect(root()).toHaveAttribute('data-skin', 'tiles')
    unmount()
    setup('keycaps')
    render(<FlightScreen />)
    expect(root()).toHaveAttribute('data-skin', 'keycaps')
  })

  it('context switches after 2 s of on-foot frames and not before', () => {
    vi.useFakeTimers()
    const telemetry = setup()
    render(<FlightScreen />)
    expect(root()).toHaveAttribute('data-ctx', 'ship')
    act(() => telemetry.push(onFoot))
    act(() => vi.advanceTimersByTime(1000))
    act(() => telemetry.push(onFoot))
    act(() => vi.advanceTimersByTime(999))
    expect(root()).toHaveAttribute('data-ctx', 'ship')
    expect(ctxButton('SHIP')).toHaveAttribute('aria-pressed', 'true')
    act(() => vi.advanceTimersByTime(1))
    expect(root()).toHaveAttribute('data-ctx', 'foot')
    expect(ctxButton('ON FOOT')).toHaveAttribute('aria-pressed', 'true')
    expect(ctxButton('SHIP')).toHaveAttribute('aria-pressed', 'false')
  })

  it('a seated frame inside the hold restarts it', () => {
    vi.useFakeTimers()
    const telemetry = setup()
    render(<FlightScreen />)
    act(() => telemetry.push(onFoot))
    act(() => vi.advanceTimersByTime(1500))
    act(() => telemetry.push(seated))
    act(() => vi.advanceTimersByTime(100))
    act(() => telemetry.push(onFoot))
    act(() => vi.advanceTimersByTime(1900))
    expect(root()).toHaveAttribute('data-ctx', 'ship')
    act(() => vi.advanceTimersByTime(100))
    expect(root()).toHaveAttribute('data-ctx', 'foot')
  })

  it('with no frames at all the context stays SHIP', () => {
    vi.useFakeTimers()
    setup()
    render(<FlightScreen />)
    act(() => vi.advanceTimersByTime(10_000))
    expect(root()).toHaveAttribute('data-ctx', 'ship')
  })

  it('pinning: a pressed context stays shown whatever the frames say; pressing it again goes back to automatic', () => {
    vi.useFakeTimers()
    const telemetry = setup()
    render(<FlightScreen />)
    act(() => telemetry.push(seated))
    fireEvent.click(ctxButton('ON FOOT'))
    expect(ctxButton('ON FOOT')).toHaveAttribute('aria-pressed', 'true')
    expect(root()).toHaveAttribute('data-ctx', 'foot')
    act(() => telemetry.push(seated))
    act(() => vi.advanceTimersByTime(5000))
    act(() => telemetry.push(seated))
    expect(root()).toHaveAttribute('data-ctx', 'foot')
    fireEvent.click(ctxButton('ON FOOT'))
    expect(root()).toHaveAttribute('data-ctx', 'ship')
    expect(ctxButton('SHIP')).toHaveAttribute('aria-pressed', 'true')
    // pinned SHIP while on-foot frames hold for 2 s: the automatic context keeps stepping underneath, so unpinning
    // shows ON FOOT at once
    fireEvent.click(ctxButton('SHIP'))
    act(() => telemetry.push(onFoot))
    act(() => vi.advanceTimersByTime(1000))
    act(() => telemetry.push(onFoot))
    act(() => vi.advanceTimersByTime(1000))
    expect(root()).toHaveAttribute('data-ctx', 'ship')
    fireEvent.click(ctxButton('SHIP'))
    expect(root()).toHaveAttribute('data-ctx', 'foot')
    expect(ctxButton('ON FOOT')).toHaveAttribute('aria-pressed', 'true')
  })

  it('frames that do not change the context do not re-render the tab', () => {
    const telemetry = setup()
    const onRender = vi.fn()
    render(
      <Profiler id="flight" onRender={onRender}>
        <FlightScreen />
      </Profiler>
    )
    act(() => telemetry.push(seated))
    const commits = onRender.mock.calls.length
    // every component of the tab reads useBca() when it renders: a steady count means no render at all
    const renders = vi.mocked(useBca).mock.calls.length
    for (let i = 0; i < 10; i++) act(() => telemetry.push({ ...seated }))
    expect(onRender.mock.calls.length).toBe(commits)
    expect(vi.mocked(useBca).mock.calls.length).toBe(renders)
  })

  it('the strip sits outside the scaled stage, so the context pair keeps its 48 px whatever the window (§4)', () => {
    setup()
    render(<FlightScreen />)
    const strip = document.querySelector('.strip')!
    const hud = document.querySelector('.hud')!
    expect(root().contains(strip)).toBe(true)
    expect(hud.contains(strip)).toBe(false)
    expect(root().contains(hud)).toBe(true)
    // the stage keeps the panel rows and gives up the strip's 40 px row and the 10 px gap under it
    expect(hud.querySelector('.row.inst')).not.toBeNull()
    expect(STAGE_H).toBe(800 - 52 - 40 - 10)
  })

  it('no telemetry shows the panels, not simulated data', () => {
    setup()
    render(<FlightScreen />)
    for (const name of ['Speed', 'Heading · altitude', 'Warnings · status', 'Shields · hull · fuel', 'Power', 'Ship', 'Flight', 'Requests', 'Radar', 'Quantum', 'Guarded']) {
      expect(screen.getByRole('heading', { name: name.toUpperCase() })).toBeInTheDocument()
    }
  })

  it('the strip shows the next stop and the ship from the log while telemetry has no name', () => {
    const telemetry = fakeTelemetry()
    const flight = { telemetry: { state: 'connected' as const, port: 2942, build: null, changed: [], error: null }, log: { armistice: null, jurisdiction: null, monitored: null, shipClass: 'DRAK_Ironclad', quantum: { destination: null, calibrating: false, arrivedAt: null }, hangarGrantedAt: null, crimeStatRaisedAt: null }, speeds: null, actions: NO_FLIGHT_ACTIONS }
    vi.mocked(useBca).mockReturnValue(bcaApi({ telemetry, settings: settings(), flight }))
    render(<FlightScreen />)
    const strip = document.querySelector('.strip')!
    expect(strip).toHaveTextContent('NEXT STOP')
    expect(strip).toHaveTextContent('Port Tressler')
    expect(strip).toHaveTextContent('DRAK_Ironclad')
    act(() => telemetry.push({ ship: shipFrame({ name: 'Ironclad Assault' }), actor: null }))
    expect(strip).toHaveTextContent('Ironclad Assault')
    expect(strip).not.toHaveTextContent('DRAK_Ironclad')
  })
})

describe('connection state in the strip (§5.5)', () => {
  const status = (over: Partial<FlightStatus>): FlightStatus => ({ state: 'off', port: null, build: null, changed: [], error: null, ...over })
  function mount(telemetryOn: boolean, over: Partial<FlightStatus>): HTMLElement {
    const s = settings()
    s.flight.telemetry = telemetryOn
    vi.mocked(useBca).mockReturnValue(bcaApi({ telemetry: fakeTelemetry(), settings: s, flight: { telemetry: status(over), log: { ...initialLogFlight(), shipClass: 'DRAK_Ironclad' }, speeds: null, actions: NO_FLIGHT_ACTIONS } }))
    render(<FlightScreen />)
    return document.querySelector('.strip')!
  }

  it('waiting: the state follows the ship identity, in mono', () => {
    const strip = mount(true, { state: 'waiting', port: 2942 })
    const state = screen.getByTestId('strip-state')
    expect(state).toHaveTextContent('WAITING FOR THE GAME · PORT 2942')
    expect(state).toHaveClass('mono')
    expect(strip.contains(state)).toBe(true)
    // after the ship identity, before the context pair
    const ship = strip.querySelector('.ship')!
    expect(ship).toHaveTextContent('DRAK_Ironclad')
    expect(ship.compareDocumentPosition(state) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(state.compareDocumentPosition(strip.querySelector('.ctx')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('changed game data: the state says so', () => {
    mount(true, { state: 'schema-mismatch', port: 2942, changed: ['VehicleState'] })
    expect(screen.getByTestId('strip-state')).toHaveTextContent('CONNECTED · GAME DATA CHANGED: VEHICLESTATE · THOSE READINGS ARE OFF')
  })

  it('connected: nothing extra', () => {
    const strip = mount(true, { state: 'connected', port: 2942 })
    expect(screen.queryByTestId('strip-state')).toBeNull()
    expect(strip).not.toHaveTextContent('CONNECTED')
  })

  it('telemetry off: nothing extra', () => {
    const strip = mount(false, { state: 'off' })
    expect(screen.queryByTestId('strip-state')).toBeNull()
    expect(strip).not.toHaveTextContent('OFF')
  })
})

describe('flight.css', () => {
  it('scopes every rule under .flight', () => {
    const body = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@keyframes[^{]*\{(?:[^{}]*\{[^}]*\})*[^}]*\}/g, '')
    const selectors = [...body.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap((m) => m[1]!.replace(/@media[^{]*\{/g, '').split(','))
    expect(selectors.length).toBeGreaterThan(100)
    for (const s of selectors) expect(s.trim()).toMatch(/^\.flight(\[|\s|$)/)
  })

  it('reduced motion turns every transition off too, not only the animations (§9)', () => {
    const body = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const at = body.indexOf('@media (prefers-reduced-motion: reduce)')
    expect(at).toBeGreaterThan(0)
    const rules = (s: string) => [...s.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: m[1]!.split(',').map((x) => x.trim()), decl: m[2]! }))
    const transitioned = rules(body.slice(0, at))
      .filter((r) => /(^|;)\s*transition\s*:/.test(r.decl))
      .flatMap((r) => r.selectors)
    expect(transitioned.length).toBeGreaterThan(10)
    const off = rules(body.slice(at))
      .filter((r) => /transition\s*:\s*none/.test(r.decl))
      .flatMap((r) => r.selectors)
    for (const s of transitioned) expect(off).toContain(s)
  })

  it('reduced motion stops the pending pulse of requests, FLIGHT READY, PING and the guarded keys (R27)', () => {
    const body = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const at = body.indexOf('@media (prefers-reduced-motion: reduce)')
    const off = [...body.slice(at).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((m) => /animation\s*:\s*none/.test(m[2]!))
      .flatMap((m) => m[1]!.split(',').map((x) => x.trim()))
    for (const s of ['.flight[data-skin] .req.pend .btn .ico', '.flight[data-skin] .start.pend span', '.flight[data-skin] .scope.pend .ico', '.flight[data-skin] .grd.pend']) {
      expect(body.slice(0, at)).toContain(s)
      expect(off).toContain(s)
    }
  })

  it("leaves the FLIGHT controls out of the app's hover border: a pressable EJECT keeps its red border (prototype)", () => {
    const hover = themeCss.match(/^button:hover[^{]*\{[^}]*\}/m)?.[0] ?? ''
    expect(hover).toContain('border-color: var(--cyan)')
    expect(hover).toContain(':not(.flight *)')
  })

  it('names the skins as the setting does', () => {
    expect(css).toContain('[data-skin="keycaps"]')
    expect(css).toContain('[data-skin="tiles"]')
    expect(css).not.toContain('[data-skin="caps"]')
  })
})

describe('flight icons', () => {
  it('has only the icons the views use: 24-grid key icons, filled Phosphor request, radar and emote icons, Tabler faces', async () => {
    const { ICONS, Icon } = await import('../../src/client/components/flight/icons')
    const keys = ['zap', 'shield', 'flame', 'cross', 'gear', 'vtol', 'door', 'lock', 'bulb', 'split', 'gauge', 'waves', 'target']
    const phosphor = ['airplane-landing', 'crosshair-simple', 'chat-circle-dots', 'broadcast']
    const emotes = ['hand-waving', 'handshake', 'medal-military', 'hands-praying', 'thumbs-up', 'thumbs-down', 'arrows-in', 'hand-palm', 'hand-pointing', 'confetti', 'hands-clapping', 'music-notes', 'barbell', 'armchair', 'bed']
    const tabler = ['mood-sing', 'mood-happy', 'mood-cry', 'mood-surprised', 'mood-tongue']
    expect(Object.keys(ICONS).sort()).toEqual([...keys, ...phosphor, ...emotes, ...tabler].sort())
    const { container } = render(
      <>
        <Icon name="gear" />
        <Icon name="broadcast" />
        <Icon name="mood-cry" />
      </>
    )
    const [gear, broadcast, cry] = container.querySelectorAll('svg')
    expect(cry).toHaveAttribute('viewBox', '0 0 24 24')
    expect(cry!.getAttribute('class')).toBe('ico tb')
    expect(gear).toHaveAttribute('viewBox', '0 0 24 24')
    expect(gear!.getAttribute('class')).toBe('ico')
    expect(broadcast).toHaveAttribute('viewBox', '0 0 256 256')
    expect(broadcast!.getAttribute('class')).toBe('ico pf')
    expect(broadcast!.querySelector('path')).not.toBeNull()
  })
})

describe('ON FOOT shows the on-foot view (slice 5)', () => {
  const log = { armistice: true, jurisdiction: null, monitored: null, shipClass: 'DRAK_Ironclad', quantum: { destination: null, calibrating: false, arrivedAt: null }, hangarGrantedAt: null, crimeStatRaisedAt: null }
  const flight = { telemetry: { state: 'connected' as const, port: 2942, build: null, changed: [], error: null }, log, speeds: null, actions: NO_FLIGHT_ACTIONS }
  const FOOT_HEADINGS = ['HEALTH', 'BODY', 'WARNINGS · STATUS', 'OUTSIDE', 'EMOTES']
  const SHIP_ONLY = ['SPEED', 'HEADING · ALTITUDE', 'SHIELDS · HULL · FUEL', 'POWER', 'RADAR', 'QUANTUM']
  const heading = (name: string): HTMLElement | null => screen.queryByRole('heading', { name })

  function mount(): ReturnType<typeof fakeTelemetry> {
    const telemetry = fakeTelemetry()
    vi.mocked(useBca).mockReturnValue(bcaApi({ telemetry, settings: settings(), flight }))
    render(<FlightScreen />)
    return telemetry
  }

  it('ON FOOT shows Health, Body, Warnings · status, Outside and Emotes and no ship panel; SHIP shows them back', () => {
    mount()
    expect(heading('SPEED')).not.toBeNull()
    expect(heading('HEALTH')).toBeNull()
    fireEvent.click(ctxButton('ON FOOT'))
    expect(root()).toHaveAttribute('data-ctx', 'foot')
    for (const name of FOOT_HEADINGS) expect(heading(name)).not.toBeNull()
    for (const name of SHIP_ONLY) expect(heading(name)).toBeNull()
    fireEvent.click(ctxButton('ON FOOT'))
    expect(heading('SPEED')).not.toBeNull()
    for (const name of FOOT_HEADINGS.filter((h) => h !== 'WARNINGS · STATUS')) expect(heading(name)).toBeNull()
  })

  it('a seated → on foot → seated flap inside 2 s never shows the on-foot view (Review Focus 1)', () => {
    vi.useFakeTimers()
    const telemetry = mount()
    act(() => telemetry.push(seated))
    for (let t = 0; t < 1900; t += 100) {
      act(() => telemetry.push(onFoot))
      act(() => vi.advanceTimersByTime(100))
      expect(heading('HEALTH')).toBeNull()
    }
    act(() => telemetry.push(seated))
    act(() => vi.advanceTimersByTime(5000))
    expect(heading('HEALTH')).toBeNull()
    expect(heading('SPEED')).not.toBeNull()
  })

  it('each view reads only its own section: no ship speed on foot, no vitals in the ship (Review Focus 5)', () => {
    const telemetry = mount()
    act(() => telemetry.push({ ship: shipFrame({ speed: 212 }), actor: full }))
    expect(screen.getByTestId('spd-value')).toHaveTextContent('212')
    expect(screen.queryByTestId('hp-value')).toBeNull()
    expect(screen.queryByTestId('bpm-value')).toBeNull()
    expect(document.querySelector('.flight')).not.toHaveTextContent('Hurston Dynamics')
    fireEvent.click(ctxButton('ON FOOT'))
    expect(screen.queryByTestId('spd-value')).toBeNull()
    expect(screen.getByTestId('hp-value')).toHaveTextContent('92')
    expect(screen.getByTestId('bpm-value')).toHaveTextContent('78')
    // the strip names the ship in either context (D6); the stage under it shows no ship reading
    expect(document.querySelector('.hud')).not.toHaveTextContent('212')
    expect(document.querySelector('.hud')).not.toHaveTextContent('Ironclad Assault')
  })

  it('a pinned context can be given at mount (the preview page)', () => {
    setup()
    render(<FlightScreen pin="foot" />)
    expect(root()).toHaveAttribute('data-ctx', 'foot')
    expect(ctxButton('ON FOOT')).toHaveAttribute('aria-pressed', 'true')
    expect(heading('HEALTH')).not.toBeNull()
    fireEvent.click(ctxButton('ON FOOT'))
    expect(root()).toHaveAttribute('data-ctx', 'ship')
  })
})
