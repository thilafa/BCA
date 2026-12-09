import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { emptyState } from '@core/model/types'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { PublicSettings } from '@shared/protocol'
import { useBca } from '../../src/client/BcaProvider'
import { GuideDialog } from '../../src/client/guide/GuideDialog'
import { EXPLAINERS, GUIDE } from '../../src/client/guide/guideText'
import { HELP } from '../../src/client/help/helpText'
import { bcaApi, FLIGHT_SETTINGS, OVERLAY_SETTINGS, contract } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', async () => ({
  useBca: vi.fn(),
  BcaProvider: ({ children }: { children: React.ReactNode }) => children
}))

const SETTINGS: PublicSettings = {
  logPath: null,
  channel: 'LIVE',
  costs: { ...DEFAULT_COSTS },
  lanEnabled: false,
  lanHttps: true,
  lanPort: 4787,
  capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: true, autoScanOnAccept: true, shutterSound: true },
  reader: { provider: 'ocr', claudeModel: 'm', claudeWorkspaceIdSet: false, openaiModel: null },
  logConfirm: 'ask',
  guideShown: true, overlay: OVERLAY_SETTINGS, flight: FLIGHT_SETTINGS
}
const CROP = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }
const LOG_LIVE = { type: 'status', log: { connected: true, path: 'C:/SC/LIVE/Game.log' } } as never

/** ship and log done; no crop, no contract */
function mockHalfDone(over: Parameters<typeof bcaApi>[0] = {}): void {
  vi.mocked(useBca).mockReturnValue(
    bcaApi({ settings: SETTINGS, status: LOG_LIVE, ...over }, { ...emptyState(), shipName: 'C2 Hercules', contracts: {} })
  )
}

const row = (title: string): HTMLElement => screen.getByRole('listitem', { name: title })
const dialog = (): HTMLElement => screen.getByRole('dialog', { name: GUIDE.title })

beforeEach(() => {
  vi.mocked(useBca).mockReset()
})

describe('GuideDialog checklist', () => {
  it('shows the title, intro, four steps and the done count; done rows show ✓ and the value, open rows their text', () => {
    mockHalfDone()
    render(<GuideDialog onClose={vi.fn()} onGo={vi.fn()} />)
    const d = dialog()
    expect(d).toHaveAttribute('aria-modal', 'true')
    expect(within(d).getByText(GUIDE.intro)).toBeInTheDocument()
    expect(within(d).getByText('2 OF 4 DONE')).toBeInTheDocument()
    expect(within(d).getAllByRole('listitem')).toHaveLength(4)

    const ship = row(GUIDE.steps.ship.title)
    expect(within(ship).getByRole('img', { name: 'DONE' })).toHaveTextContent('✓')
    expect(within(ship).getByText('C2 Hercules')).toBeInTheDocument()
    expect(within(ship).queryByText(GUIDE.steps.ship.text())).toBeNull()

    const log = row(GUIDE.steps.log.title)
    expect(within(log).getByRole('img', { name: 'DONE' })).toBeInTheDocument()
    expect(within(log).getByText('LIVE')).toBeInTheDocument()

    const scan = row(GUIDE.steps.scan.title)
    expect(within(scan).getByRole('img', { name: 'TO DO' })).toHaveTextContent('○')
    expect(within(scan).getByText(GUIDE.steps.scan.text())).toBeInTheDocument()

    const contract = row(GUIDE.steps.contract.title)
    expect(within(contract).getByText(GUIDE.steps.contract.text('Ctrl+Shift+F9'))).toBeInTheDocument()

    // focus goes to CLOSE on open
    expect(within(d).getByRole('button', { name: GUIDE.close })).toHaveFocus()
  })

  it('all four done: ALL SET', () => {
    // the contract step: a scanned (origin user) contract
    vi.mocked(useBca).mockReturnValue(
      bcaApi(
        { settings: { ...SETTINGS, capture: { ...SETTINGS.capture, crop: CROP } }, status: LOG_LIVE },
        { shipName: 'C2 Hercules', contracts: { C1: contract({ origin: 'user' }) } }
      )
    )
    render(<GuideDialog onClose={vi.fn()} onGo={vi.fn()} />)
    expect(within(dialog()).getByText(GUIDE.allSet)).toBeInTheDocument()
    expect(within(dialog()).queryByText(/OF 4 DONE/)).toBeNull()
  })

  it('on a second screen the PC-only steps say DO THIS ON THE PC instead of GO', () => {
    mockHalfDone({ local: false })
    render(<GuideDialog onClose={vi.fn()} onGo={vi.fn()} />)
    // an open PC-only step says so; a done one (the log here) keeps its tick and value, with no DO THIS ON THE PC
    const scan = row(GUIDE.steps.scan.title)
    expect(within(scan).getByText(GUIDE.onThePc)).toBeInTheDocument()
    expect(within(scan).queryByRole('button')).toBeNull()
    const log = row(GUIDE.steps.log.title)
    expect(within(log).getByRole('img', { name: 'DONE' })).toBeInTheDocument()
    expect(within(log).getByText('LIVE')).toBeInTheDocument()
    expect(within(log).queryByText(GUIDE.onThePc)).toBeNull()
    expect(within(log).queryByRole('button')).toBeNull()
    for (const id of ['ship', 'contract'] as const) {
      const r = row(GUIDE.steps[id].title)
      expect(within(r).getByRole('button', { name: GUIDE.go })).toBeInTheDocument()
      expect(within(r).queryByText(GUIDE.onThePc)).toBeNull()
    }
  })

  it("a row's GO calls onGo with its target", () => {
    mockHalfDone()
    const onGo = vi.fn()
    render(<GuideDialog onClose={vi.fn()} onGo={onGo} />)
    fireEvent.click(within(row(GUIDE.steps.ship.title)).getByRole('button', { name: GUIDE.go }))
    expect(onGo).toHaveBeenLastCalledWith({ view: 'settings', section: 'SHIP' })
    fireEvent.click(within(row(GUIDE.steps.log.title)).getByRole('button', { name: GUIDE.go }))
    expect(onGo).toHaveBeenLastCalledWith({ view: 'settings', section: 'LOG' })
    fireEvent.click(within(row(GUIDE.steps.scan.title)).getByRole('button', { name: GUIDE.go }))
    expect(onGo).toHaveBeenLastCalledWith({ view: 'settings', section: 'CAPTURE' })
    fireEvent.click(within(row(GUIDE.steps.contract.title)).getByRole('button', { name: GUIDE.go }))
    expect(onGo).toHaveBeenLastCalledWith({ view: 'cargo/manifest' })
    expect(onGo).toHaveBeenCalledTimes(4)
  })

  it('CLOSE, Escape and a backdrop click call onClose; a click inside the dialog does not', () => {
    mockHalfDone()
    const onClose = vi.fn()
    render(<GuideDialog onClose={onClose} onGo={vi.fn()} />)
    fireEvent.click(within(dialog()).getByText(GUIDE.intro))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(within(dialog()).getByRole('button', { name: GUIDE.close }))
    expect(onClose).toHaveBeenCalledTimes(1)
    // Escape is the guide's alone: cancelled, and stopped before window listeners
    const onWindowKey = vi.fn()
    window.addEventListener('keydown', onWindowKey)
    try {
      expect(fireEvent.keyDown(within(dialog()).getByRole('button', { name: GUIDE.close }), { key: 'Escape' })).toBe(false)
    } finally {
      window.removeEventListener('keydown', onWindowKey)
    }
    expect(onWindowKey).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(2)
    fireEvent.click(dialog().parentElement!)
    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it('Tab stays inside the dialog, and the focus goes back to where it was when the dialog closes', () => {
    mockHalfDone()
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const { rerender } = render(<GuideDialog onClose={vi.fn()} onGo={vi.fn()} />)
    const close = within(dialog()).getByRole('button', { name: GUIDE.close })
    expect(close).toHaveFocus()
    // Shift+Tab on the first control wraps to the last
    expect(fireEvent.keyDown(close, { key: 'Tab', shiftKey: true })).toBe(false)
    const buttons = within(dialog()).getAllByRole('button')
    expect(buttons.at(-1)).toHaveFocus()
    // Tab on the last wraps to the first
    expect(fireEvent.keyDown(buttons.at(-1)!, { key: 'Tab' })).toBe(false)
    expect(close).toHaveFocus()
    rerender(<></>)
    expect(opener).toHaveFocus()
    opener.remove()
  })

  it('is rendered into <body>', () => {
    mockHalfDone()
    const { container } = render(<GuideDialog onClose={vi.fn()} onGo={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
    expect(dialog().closest('body')).toBe(document.body)
  })
})

describe('GuideDialog explainers', () => {
  it('ROUTE: intro and its terms from the help catalog; BACK returns to the checklist', () => {
    mockHalfDone()
    render(<GuideDialog onClose={vi.fn()} onGo={vi.fn()} />)
    fireEvent.click(within(dialog()).getByRole('button', { name: 'ROUTE' }))
    const d = dialog()
    expect(within(d).getByRole('heading', { name: 'ROUTE' })).toBeInTheDocument()
    expect(within(d).getByText(EXPLAINERS.route.intro)).toBeInTheDocument()
    for (const id of ['route.start', 'route.stopDone', 'route.autoOrder', 'route.manual'] as const) {
      expect(within(d).getByText(HELP[id].title)).toBeInTheDocument()
      expect(within(d).getByText(HELP[id].body)).toBeInTheDocument()
    }
    expect(['START', 'STOP DONE', 'AUTO-ORDER', 'MANUAL'].every((t) => within(d).queryByText(t))).toBe(true)
    expect(within(d).queryByText(GUIDE.intro)).toBeNull()
    fireEvent.click(within(d).getByRole('button', { name: GUIDE.back }))
    expect(within(dialog()).getByText(GUIDE.intro)).toBeInTheDocument()
    expect(within(dialog()).getAllByRole('listitem')).toHaveLength(4)
  })

  it('SECOND SCREEN: three numbered steps, the HTTPS term and a GO to Settings › SECOND SCREEN, also on a second screen', () => {
    mockHalfDone({ local: false })
    const onGo = vi.fn()
    render(<GuideDialog onClose={vi.fn()} onGo={onGo} />)
    fireEvent.click(within(dialog()).getByRole('button', { name: 'SECOND SCREEN' }))
    const d = dialog()
    expect(within(d).getByText(EXPLAINERS.second.intro)).toBeInTheDocument()
    const steps = within(d).getByRole('list', { name: 'STEPS' })
    expect(within(steps).getAllByRole('listitem').map((li) => li.textContent)).toEqual(EXPLAINERS.second.steps)
    expect(steps.tagName).toBe('OL')
    expect(within(d).getByText(HELP['lan.https'].title)).toBeInTheDocument()
    expect(within(d).getByText(HELP['lan.https'].body)).toBeInTheDocument()
    fireEvent.click(within(d).getByRole('button', { name: GUIDE.go }))
    expect(onGo).toHaveBeenCalledWith({ view: 'settings', section: 'SECOND SCREEN' })
  })

  it('HOLD and MANIFEST list their catalog terms', () => {
    mockHalfDone()
    render(<GuideDialog onClose={vi.fn()} onGo={vi.fn()} />)
    for (const [card, id] of [
      ['HOLD', 'hold'],
      ['MANIFEST', 'manifest']
    ] as const) {
      fireEvent.click(within(dialog()).getByRole('button', { name: card }))
      for (const t of EXPLAINERS[id].terms) expect(within(dialog()).getByText(HELP[t.help].body)).toBeInTheDocument()
      expect(within(dialog()).queryByRole('button', { name: GUIDE.go })).toBeNull()
      fireEvent.click(within(dialog()).getByRole('button', { name: GUIDE.back }))
    }
  })
})
