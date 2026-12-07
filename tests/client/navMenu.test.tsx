// The BCA key and the menu (spec §6–§7): the key's look and light, the drawer's order, closing, Esc and the status chips
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { useState } from 'react'
import type { FlightStatus } from '@shared/telemetry'
import type { UpdateStatus } from '@shared/protocol'
import navCss from '../../src/client/nav/nav.css?raw'
import { BcaKey } from '../../src/client/nav/BcaKey'
import { Menu, useMenuHotkey, type MenuProps } from '../../src/client/nav/Menu'
import { MODULES } from '../../src/client/nav/nav'
import type { StatusSnapshot } from '../../src/client/components/StatusChips'
import { isReadQueueNotice } from '../../src/client/components/StatusChips'
import type { ReadQueueStatus } from '@shared/protocol'
import { useHoldFocus } from '../../src/client/components/hold/holdFocus'

const tlm = (over: Partial<FlightStatus>): FlightStatus => ({ state: 'off', port: null, build: null, changed: [], error: null, ...over })
const update = (state: UpdateStatus['state'], over: Partial<UpdateStatus> = {}): UpdateStatus => ({ state, version: null, error: null, ...over })

const HEALTHY: StatusSnapshot = {
  log: { connected: true, path: 'p' },
  ship: 'Caterpillar',
  connected: true,
  stateError: null,
  warnings: [],
  offGrid: false,
  update: null,
  telemetry: null
}

function renderMenu(over: Partial<MenuProps> = {}, status: Partial<StatusSnapshot> = {}): MenuProps {
  const props: MenuProps = {
    open: true,
    onClose: vi.fn(),
    current: 'hud',
    hudContext: 'ship',
    status: { ...HEALTHY, ...status },
    onGo: vi.fn(),
    onGuide: vi.fn(),
    onShip: vi.fn(),
    ...over
  }
  render(<Menu {...props} />)
  return props
}

const menu = (): HTMLElement => screen.getByRole('dialog', { name: 'BCA menu' })

describe('BcaKey', () => {
  it('is a 96×44 key with the menu icon, the BCA wordmark and a status dot', () => {
    const onOpen = vi.fn()
    render(<BcaKey light="ok" onOpen={onOpen} />)
    const key = screen.getByRole('button', { name: 'Open the BCA menu' })
    expect(key).toHaveClass('bca-key')
    expect(key.style.width).toBe('96px')
    expect(key.style.height).toBe('44px')
    expect(key.querySelector('svg path')).toHaveAttribute('d', 'M4 7h16M4 12h16M4 17h16')
    expect(key).toHaveTextContent('BCA')
    expect(key.querySelector('.bca-key-dot')).toHaveClass('ok')
    fireEvent.click(key)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('colors the dot by the light', () => {
    const { rerender } = render(<BcaKey light="attention" onOpen={() => {}} />)
    expect(document.querySelector('.bca-key-dot')).toHaveClass('attention')
    rerender(<BcaKey light="down" onOpen={() => {}} />)
    expect(document.querySelector('.bca-key-dot')).toHaveClass('down')
    expect(document.querySelector('.bca-key-dot')).not.toHaveClass('ok')
  })

  // owner ruling 2026-12-07: while a read is in progress the dot blinks slowly in its own colour, and the key says so
  describe('while the read queue reads', () => {
    afterEach(() => vi.useRealTimers())
    const IDLE: ReadQueueStatus = { reading: false, waiting: 0, capturedAt: null, fullAt: null, failed: null }
    const dot = (): Element => document.querySelector('.bca-key-dot')!
    const key = (): HTMLElement => screen.getByRole('button', { name: 'Open the BCA menu' })

    it('blinks the dot in its colour and describes the read (not colour or motion only)', () => {
      render(<BcaKey light="ok" onOpen={() => {}} readQueue={{ ...IDLE, reading: true, waiting: 2 }} />)
      expect(dot()).toHaveClass('ok')
      expect(dot()).toHaveClass('reading')
      expect(key()).toHaveAccessibleDescription('Reading 1 of 3')
      expect(key()).toHaveAttribute('title', 'Reading 1 of 3')
    })

    it('a notice wins: amber and steady; idle: as before', () => {
      const { rerender } = render(<BcaKey light="ok" onOpen={() => {}} readQueue={{ ...IDLE, reading: true, waiting: 9, fullAt: new Date().toISOString() }} />)
      expect(dot()).toHaveClass('attention')
      expect(dot()).not.toHaveClass('reading')
      expect(key()).not.toHaveAttribute('title')
      rerender(<BcaKey light="ok" onOpen={() => {}} readQueue={IDLE} />)
      expect(dot()).toHaveClass('ok')
      expect(dot()).not.toHaveClass('reading')
      expect(key()).not.toHaveAccessibleDescription()
    })

    it('ticks on its own: an aged notice gives way to the blink', () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
      vi.setSystemTime(Date.parse('2026-12-07T12:00:00.000Z'))
      render(<BcaKey light="ok" onOpen={() => {}} readQueue={{ ...IDLE, reading: true, fullAt: new Date().toISOString() }} />)
      expect(dot()).toHaveClass('attention')
      act(() => vi.advanceTimersByTime(5000))
      expect(dot()).toHaveClass('ok')
      expect(dot()).toHaveClass('reading')
    })

    it('stops blinking under prefers-reduced-motion (nav.css)', () => {
      const css = navCss
      expect(css).toMatch(/\.bca-key-dot\.reading\s*\{[^}]*animation:[^;]*steps\(/)
      expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[^@]*\.bca-key-dot\.reading\s*\{\s*animation: none/)
    })
  })
})

describe('MODULES HUD context', () => {
  it('tags the HUD entries with their pinned context', () => {
    expect(MODULES[1].views.map((v) => v.hudContext)).toEqual(['ship', 'foot'])
    expect(MODULES[0].views.every((v) => v.hudContext === undefined)).toBe(true)
  })
})

describe('Menu', () => {
  it('renders nothing while closed', () => {
    renderMenu({ open: false })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('lists ×, the wordmark, the chips, HOME, the modules and their views, then CONNECTIONS, SETTINGS, FULL SCREEN and ?', () => {
    Object.defineProperty(document, 'fullscreenEnabled', { value: true, configurable: true })
    try {
      renderMenu()
      const m = menu()
      const order = Array.from(m.querySelectorAll('[data-menu-part]')).map((el) => el.getAttribute('data-menu-part'))
      expect(order).toEqual(['head', 'chips', 'home', 'module:cargo', 'module:hud', 'foot'])
      expect(within(m).getByRole('button', { name: 'Close the menu' })).toBeInTheDocument()
      const items = within(m)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim())
      expect(items).toEqual([
        'Close the menu',
        'Ship Caterpillar · change in Settings',
        'HOME',
        'MANIFEST',
        'ROUTE',
        'HOLD',
        'SHIP',
        'ON FOOT',
        'CONNECTIONS',
        'SETTINGS',
        'FULL SCREEN',
        'Getting started'
      ])
      expect(within(m).getByText('CARGO')).toBeInTheDocument()
      expect(within(m).getByText('HUD')).toBeInTheDocument()
    } finally {
      delete (document as unknown as Record<string, unknown>).fullscreenEnabled
    }
  })

  it('lights the current view only, and its module heading', () => {
    renderMenu({ current: 'hud', hudContext: 'foot' })
    const lit = menu().querySelectorAll('[aria-current="page"]')
    expect(Array.from(lit).map((el) => el.textContent)).toEqual(['ON FOOT'])
    expect(screen.getByRole('button', { name: 'ON FOOT' })).toHaveClass('lit')
    expect(screen.getByRole('button', { name: 'SHIP' })).not.toHaveClass('lit')
    expect(screen.getByText('HUD')).toHaveClass('lit')
    expect(screen.getByText('CARGO')).not.toHaveClass('lit')
  })

  it('lights SHIP when the HUD has no pinned context yet', () => {
    renderMenu({ current: 'hud', hudContext: null })
    expect(screen.getByRole('button', { name: 'SHIP' })).toHaveAttribute('aria-current', 'page')
  })

  it('lights a CARGO view by its id, and its module heading', () => {
    renderMenu({ current: 'cargo/route' })
    expect(screen.getByRole('button', { name: 'ROUTE' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByText('CARGO')).toHaveClass('lit')
  })

  it('goes to a view and closes; a HUD entry carries its context', () => {
    const p = renderMenu({ current: 'home' })
    fireEvent.click(screen.getByRole('button', { name: 'ON FOOT' }))
    expect(p.onGo).toHaveBeenLastCalledWith('hud', 'foot')
    fireEvent.click(screen.getByRole('button', { name: 'HOLD' }))
    expect(p.onGo).toHaveBeenLastCalledWith('cargo/hold', undefined)
    fireEvent.click(screen.getByRole('button', { name: 'HOME' }))
    expect(p.onGo).toHaveBeenLastCalledWith('home', undefined)
    fireEvent.click(screen.getByRole('button', { name: 'CONNECTIONS' }))
    expect(p.onGo).toHaveBeenLastCalledWith('connections', undefined)
    fireEvent.click(screen.getByRole('button', { name: 'SETTINGS' }))
    expect(p.onGo).toHaveBeenLastCalledWith('settings', undefined)
    expect(p.onClose).toHaveBeenCalledTimes(5)
  })

  it('? opens the guide and the ship chip opens Settings › SHIP, each closing the menu', () => {
    const p = renderMenu()
    fireEvent.click(screen.getByRole('button', { name: 'Getting started' }))
    expect(p.onGuide).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Ship Caterpillar · change in Settings' }))
    expect(p.onShip).toHaveBeenCalledTimes(1)
    expect(p.onClose).toHaveBeenCalledTimes(2)
  })

  it('closes on the backdrop and on ×', () => {
    const p = renderMenu()
    const closers = screen.getAllByRole('button', { name: 'Close the menu' })
    // × in the drawer's head, then the backdrop
    expect(closers).toHaveLength(2)
    expect(closers[1]).toHaveClass('bca-menu-backdrop')
    fireEvent.click(closers[0])
    fireEvent.click(closers[1])
    expect(p.onClose).toHaveBeenCalledTimes(2)
  })
})

describe('Menu full screen', () => {
  let fsElement: Element | null
  const doc = document as unknown as Record<string, unknown>
  beforeEach(() => {
    fsElement = null
    Object.defineProperty(document, 'fullscreenEnabled', { value: true, configurable: true })
    Object.defineProperty(document, 'fullscreenElement', { get: () => fsElement, configurable: true })
    document.documentElement.requestFullscreen = vi.fn(() => Promise.resolve()) as never
    doc.exitFullscreen = vi.fn(() => Promise.resolve())
  })
  afterEach(() => {
    delete doc.fullscreenEnabled
    delete doc.fullscreenElement
    delete doc.exitFullscreen
  })

  it('toggles full screen through the shared control and follows fullscreenchange', () => {
    renderMenu()
    fireEvent.click(screen.getByRole('button', { name: 'FULL SCREEN' }))
    expect(document.documentElement.requestFullscreen).toHaveBeenCalledTimes(1)
    fsElement = document.documentElement
    act(() => void document.dispatchEvent(new Event('fullscreenchange')))
    fireEvent.click(screen.getByRole('button', { name: 'EXIT FULL SCREEN' }))
    expect(doc.exitFullscreen).toHaveBeenCalledTimes(1)
  })

  it('has no FULL SCREEN where full screen is unavailable (the Electron window)', () => {
    const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 Chrome/130 Electron/33.0.0 Safari/537.36')
    renderMenu()
    expect(screen.queryByRole('button', { name: /FULL SCREEN/ })).toBeNull()
    ua.mockRestore()
  })
})

describe('useMenuHotkey', () => {
  const esc = (): void => void act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))

  function mount(initial: boolean): { result: { current: boolean } } {
    const { result } = renderHook(() => {
      const [open, setOpen] = useState(initial)
      useMenuHotkey(open, setOpen)
      return open
    })
    return { result }
  }

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('Esc opens the menu when closed and closes it when open', () => {
    const { result } = mount(false)
    esc()
    expect(result.current).toBe(true)
    esc()
    expect(result.current).toBe(false)
  })

  it('ignores other keys', () => {
    const { result } = mount(false)
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })))
    expect(result.current).toBe(false)
  })

  it('does nothing while a role=dialog is open (the dialog takes the Esc)', () => {
    const { result } = mount(false)
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.appendChild(dialog)
    esc()
    expect(result.current).toBe(false)
    dialog.remove()
    esc()
    expect(result.current).toBe(true)
  })

  it('does nothing while a <dialog open> is in the document', () => {
    const { result } = mount(false)
    const dialog = document.createElement('dialog')
    dialog.setAttribute('open', '')
    document.body.appendChild(dialog)
    esc()
    expect(result.current).toBe(false)
  })

  it('still closes the open menu, whose own drawer is a dialog', () => {
    const p = { open: true, setOpen: vi.fn() }
    function Harness(): React.JSX.Element {
      useMenuHotkey(p.open, p.setOpen)
      return <Menu open onClose={() => {}} current="home" hudContext={null} status={HEALTHY} onGo={() => {}} onGuide={() => {}} onShip={() => {}} />
    }
    render(<Harness />)
    esc()
    expect(p.setOpen).toHaveBeenCalledWith(false)
  })

  it('stops listening when unmounted', () => {
    const setOpen = vi.fn()
    const { unmount } = renderHook(() => useMenuHotkey(false, setOpen))
    unmount()
    esc()
    expect(setOpen).not.toHaveBeenCalled()
  })
  it.each([
    ['an input', () => document.createElement('input')],
    ['a textarea', () => document.createElement('textarea')],
    ['a select', () => document.createElement('select')],
    [
      'a contenteditable',
      () => {
        const d = document.createElement('div')
        d.setAttribute('contenteditable', 'true')
        return d
      }
    ]
  ])('ignores an Esc typed in %s (an inline edit takes it)', (_name, make) => {
    const { result } = mount(false)
    const field = make()
    document.body.appendChild(field)
    act(() => void field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(result.current).toBe(false)
  })

  it('does nothing while something on screen claims the Esc ([data-esc-claim])', () => {
    const { result } = mount(false)
    const claim = document.createElement('span')
    claim.setAttribute('data-esc-claim', '')
    document.body.appendChild(claim)
    esc()
    expect(result.current).toBe(false)
    claim.remove()
    esc()
    expect(result.current).toBe(true)
  })

  it('does not open the menu when a dialog removes itself in its own Esc handler', () => {
    const { result } = mount(false)
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.appendChild(dialog)
    // the dialog's handler runs (and removes it) before the key bubbles up to the window
    const own = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') dialog.remove()
    }
    document.addEventListener('keydown', own)
    try {
      act(() => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
      expect(document.querySelector('[role="dialog"]')).toBeNull()
      expect(result.current).toBe(false)
    } finally {
      document.removeEventListener('keydown', own)
    }
  })

  it('ignores an Esc already used up (defaultPrevented)', () => {
    const { result } = mount(false)
    const field = document.createElement('div')
    document.body.appendChild(field)
    field.addEventListener('keydown', (e) => e.preventDefault())
    act(() => void field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
    expect(result.current).toBe(false)
  })

  it('ignores a held Esc (key repeat)', () => {
    const { result } = mount(false)
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', repeat: true })))
    expect(result.current).toBe(false)
  })
})

describe('useMenuHotkey with something on screen claiming Esc', () => {
  const PIN = { kind: 'box', boxId: 'a' } as const
  const esc = (): void => void act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))

  function mount(initial: boolean) {
    return renderHook(() => {
      const focus = useHoldFocus()
      const [open, setOpen] = useState(initial)
      useMenuHotkey(open, setOpen)
      return { focus, open }
    })
  }

  it('an open menu is the top layer: one Esc closes it and the HOLD pin under it stays', () => {
    const { result } = mount(true)
    act(() => result.current.focus.setPin(PIN))
    expect(document.querySelector('[data-esc-claim]')).not.toBeNull()
    esc()
    expect(result.current.open).toBe(false)
    expect(result.current.focus.pin).toEqual(PIN)
  })

  it('with the menu closed the claim owner keeps its Esc: the pin goes, the menu stays closed', () => {
    const { result } = mount(false)
    act(() => result.current.focus.setPin(PIN))
    esc()
    expect(result.current.focus.pin).toBeNull()
    expect(result.current.open).toBe(false)
  })

  it('an open menu leaves the Esc to a modal dialog opened over it (the guide): the dialog gets it, the menu stays', () => {
    const { result } = mount(true)
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('aria-modal', 'true')
    document.body.appendChild(dialog)
    const got = vi.fn()
    document.addEventListener('keydown', got)
    try {
      esc()
      // a window-dispatched event never reaches document; dispatch from the dialog to see it gets through
      act(() => void dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
      expect(got).toHaveBeenCalledTimes(1)
      expect(result.current.open).toBe(true)
    } finally {
      document.removeEventListener('keydown', got)
      dialog.remove()
    }
  })

  it('an open menu takes the Esc over a non-modal side panel (HOLD ADJUST ABOARD): it closes, the pin stays', () => {
    const { result } = mount(true)
    act(() => result.current.focus.setPin(PIN))
    const panel = document.createElement('aside')
    panel.setAttribute('role', 'dialog')
    panel.setAttribute('aria-label', 'Adjust aboard')
    document.body.appendChild(panel)
    try {
      esc()
      expect(result.current.open).toBe(false)
      expect(result.current.focus.pin).toEqual(PIN)
    } finally {
      panel.remove()
    }
  })

  it('a held Esc does not reopen the menu it just closed', () => {
    const { result } = mount(true)
    esc()
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', repeat: true })))
    expect(result.current.open).toBe(false)
  })
})

describe('Menu focus', () => {
  it('focuses × on open and gives the focus back to the BCA key on close', () => {
    function Harness(): React.JSX.Element {
      const [open, setOpen] = useState(false)
      return (
        <>
          <BcaKey light="ok" onOpen={() => setOpen(true)} />
          <Menu {...menuProps({})} open={open} onClose={() => setOpen(false)} />
        </>
      )
    }
    render(<Harness />)
    const key = screen.getByRole('button', { name: 'Open the BCA menu' })
    fireEvent.click(key)
    expect(document.activeElement).toBe(screen.getAllByRole('button', { name: 'Close the menu' })[0])
    fireEvent.click(screen.getAllByRole('button', { name: 'Close the menu' })[0])
    expect(document.activeElement).toBe(key)
  })

  it('focuses × without a focus ring, as the approved mockup opens (a tap on the key draws none)', () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    try {
      render(<Menu {...menuProps({})} open onClose={() => {}} />)
      const close = screen.getAllByRole('button', { name: 'Close the menu' })[0]
      const call = focus.mock.instances.findIndex((el) => el === close)
      expect(call).toBeGreaterThanOrEqual(0)
      expect(focus.mock.calls[call]![0]).toEqual({ focusVisible: false })
    } finally {
      focus.mockRestore()
    }
  })

  it('keeps Tab inside the open drawer: past the last control to ×, Shift+Tab from × to the last', () => {
    render(
      <>
        <button type="button">UNDER THE MENU</button>
        <Menu {...menuProps({})} open onClose={() => {}} />
      </>
    )
    const drawer = screen.getByRole('dialog', { name: 'BCA menu' })
    const close = within(drawer).getByRole('button', { name: 'Close the menu' })
    const controls = within(drawer).getAllByRole('button')
    const last = controls.at(-1)!
    expect(last).toHaveAccessibleName('Getting started')
    last.focus()
    fireEvent.keyDown(last, { key: 'Tab' })
    expect(document.activeElement).toBe(close)
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)
    // between the ends Tab is the browser's own
    const middle = controls[1]!
    middle.focus()
    const e = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    middle.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(false)
  })

  it('leaves the focus alone when what the menu opened took it (the guide)', () => {
    function Harness(): React.JSX.Element {
      const [open, setOpen] = useState(true)
      const [guide, setGuide] = useState(false)
      return (
        <>
          <BcaKey light="ok" onOpen={() => setOpen(true)} />
          <Menu {...menuProps({})} open={open} onClose={() => setOpen(false)} onGuide={() => setGuide(true)} />
          {guide && (
            <div role="dialog" aria-label="Guide">
              <button type="button" autoFocus>
                CLOSE GUIDE
              </button>
            </div>
          )}
        </>
      )
    }
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Getting started' }))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'CLOSE GUIDE' }))
  })
})

// ported from TopBand.test.tsx, FlightScreen.test.tsx (TLM), offGridUi.test.tsx and update.test.tsx: the chips
// behave in the menu exactly as they did in the top band
describe('Menu status chips', () => {
  it('shows the log error text and a red NO SHIP chip', () => {
    renderMenu({}, { log: { connected: false, path: null, error: 'file not found' }, ship: null })
    expect(screen.getByTestId('log-chip')).toHaveTextContent('file not found')
    expect(screen.getByTestId('log-chip')).toHaveClass('bad')
    expect(screen.getByTestId('ship-chip')).toHaveTextContent('NO SHIP')
    expect(screen.getByTestId('ship-chip')).toHaveClass('bad')
  })

  it('the ship chip is a touch-size button, with or without a ship', () => {
    renderMenu({}, { ship: null })
    expect(screen.getByRole('button', { name: 'No ship · choose one in Settings' })).toHaveClass('touch-target', 'chip-ship')
  })

  it('shows a healthy log chip and the ship name, and no CONNECTION LOST', () => {
    renderMenu()
    expect(screen.getByTestId('log-chip')).toHaveClass('ok')
    expect(screen.getByTestId('ship-chip')).toHaveTextContent('Caterpillar')
    expect(screen.queryByText('CONNECTION LOST')).toBeNull()
  })

  it('shows a red STATE NOT SAVED chip and amber warning chips', () => {
    renderMenu({}, { stateError: 'STATE NOT SAVED: EACCES', warnings: ['STATE RESET: saved state could not be planned (x); moved to state.json.bad'] })
    expect(screen.getByTestId('state-chip')).toHaveTextContent('STATE NOT SAVED: EACCES')
    expect(screen.getByTestId('state-chip')).toHaveClass('bad')
    expect(screen.getByText(/STATE RESET/)).toHaveClass('amber')
  })

  it('has no state chip while saves succeed', () => {
    renderMenu()
    expect(screen.queryByTestId('state-chip')).toBeNull()
  })

  it('shows CONNECTION LOST when the socket is down', () => {
    renderMenu({}, { connected: false })
    expect(screen.getByRole('status')).toHaveTextContent('CONNECTION LOST')
  })

  it('shows OFF-GRID in red while cargo is off the grid', () => {
    renderMenu({}, { offGrid: true })
    expect(screen.getByText('OFF-GRID')).toHaveClass('chip', 'bad')
  })

  it('shows the UPDATE READY chip only for a downloaded update', () => {
    renderMenu({}, { update: update('downloading', { version: '1.2.0' }) })
    expect(screen.queryByTestId('update-chip')).toBeNull()
  })

  it('shows UPDATE READY', () => {
    renderMenu({}, { update: update('ready', { version: '1.2.0' }) })
    expect(screen.getByTestId('update-chip')).toHaveTextContent('UPDATE READY')
  })

  it('TELEMETRY chip: absent with telemetry off, green when connected, amber while waiting, red on changed game data', () => {
    const { rerender } = render(<Menu {...menuProps({ telemetry: null })} />)
    expect(screen.queryByTestId('tlm-chip')).toBeNull()
    rerender(<Menu {...menuProps({ telemetry: tlm({ state: 'off' }) })} />)
    expect(screen.queryByTestId('tlm-chip')).toBeNull()
    rerender(<Menu {...menuProps({ telemetry: tlm({ state: 'connected', port: 2942 }) })} />)
    expect(screen.getByTestId('tlm-chip')).toHaveClass('ok')
    expect(screen.getByTestId('tlm-chip')).toHaveAttribute('title', 'TELEMETRY · CONNECTED · PORT 2942')
    expect(screen.getByTestId('tlm-chip')).toHaveTextContent('TELEMETRY')
    rerender(<Menu {...menuProps({ telemetry: tlm({ state: 'waiting', port: 2942 }) })} />)
    expect(screen.getByTestId('tlm-chip')).toHaveClass('amber')
    rerender(<Menu {...menuProps({ telemetry: tlm({ state: 'schema-mismatch', changed: ['ShipInfo'] }) })} />)
    expect(screen.getByTestId('tlm-chip')).toHaveClass('bad')
    rerender(<Menu {...menuProps({ telemetry: tlm({ state: 'error', error: 'NO ANSWER' }) })} />)
    expect(screen.getByTestId('tlm-chip')).toHaveClass('bad')
  })

  it('orders the chips CONNECTION LOST, LOG, TELEMETRY, ship, then the alerts', () => {
    renderMenu({}, { telemetry: tlm({ state: 'connected' }), update: update('ready'), offGrid: true, stateError: 'STATE NOT SAVED: X', warnings: ['W1'], connected: false })
    const chips = Array.from(menu().querySelectorAll('.chip')).map((c) => c.getAttribute('data-testid') ?? c.textContent?.trim())
    expect(chips).toEqual(['CONNECTION LOST', 'log-chip', 'tlm-chip', 'ship-chip', 'update-chip', 'offgrid-chip', 'state-chip', 'W1'])
  })
})

// the top band's read queue chip (spec 2026-12-05 §3), ported from TopBand.test.tsx: it is a menu status chip now
describe('Menu read queue status', () => {
  afterEach(() => vi.useRealTimers())

  /** the shell's path: the raw queue into the menu's status; the chip ticks on its own */
  function QueueMenu({ q }: { q: ReadQueueStatus }): React.JSX.Element {
    return <Menu {...menuProps({ readQueue: q })} />
  }

  it('shows the line in the status chips, and drops the CAPTURED prefix when the capture notice ages', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    vi.setSystemTime(Date.parse('2026-12-06T12:00:00.000Z'))
    const q = { reading: true, waiting: 2, capturedAt: new Date().toISOString(), fullAt: null, failed: null }
    render(<QueueMenu q={q} />)
    const chips = within(menu()).getByRole('group', { name: 'Status' })
    expect(within(chips).getByTestId('read-queue-chip')).toHaveTextContent('CAPTURED · READING 1/3')
    expect(within(chips).getByTestId('read-queue-chip')).not.toHaveClass('amber')
    act(() => vi.advanceTimersByTime(3000))
    expect(within(chips).getByTestId('read-queue-chip')).toHaveTextContent(/^READING 1\/3$/)
  })

  it('a full queue is an amber chip (and a notice for the key); idle shows none', () => {
    const now = new Date().toISOString()
    const { rerender } = render(<QueueMenu q={{ reading: true, waiting: 10, capturedAt: null, fullAt: now, failed: null }} />)
    expect(screen.getByTestId('read-queue-chip')).toHaveTextContent('READ QUEUE FULL')
    expect(screen.getByTestId('read-queue-chip')).toHaveClass('amber')
    expect(isReadQueueNotice('READ QUEUE FULL')).toBe(true)
    expect(isReadQueueNotice('CAPTURED · READING 1/2')).toBe(false)
    rerender(<QueueMenu q={{ reading: false, waiting: 0, capturedAt: null, fullAt: null, failed: null }} />)
    expect(screen.queryByTestId('read-queue-chip')).toBeNull()
  })
})

function menuProps(status: Partial<StatusSnapshot>): MenuProps {
  return { open: true, onClose: () => {}, current: 'home', hudContext: null, status: { ...HEALTHY, ...status }, onGo: () => {}, onGuide: () => {}, onShip: () => {} }
}
