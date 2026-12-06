// Freight terminal reads in the app (Polish 2 §4.5, fix round 1): a clean read is recorded on its own with LOADED
// and UNDO; anything else is reviewed: the contract can always be changed (or skipped as NOT IN BCA), a mismatch
// offers the terminal's total, a tile's size is set in the review and taught only on CONFIRM.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../../src/client/App'
import { useBca, type BcaApi } from '../../src/client/BcaProvider'
import { CalibrateScreen } from '../../src/client/screens/CalibrateScreen'
import type { Location } from '@core/data/reference'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { ReadResult } from '@core/reader/types'
import { bcaApi, FLIGHT_SETTINGS, OVERLAY_SETTINGS, contract, LOCATIONS } from './bcaFixtures'
import { objective } from '../builders'
import { freightRead, type GroupSpec } from '../core/reader/freight/freightFixtures'

vi.mock('../../src/client/BcaProvider', async () => ({
  useBca: vi.fn(),
  BcaProvider: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('../../src/client/screens/ManifestScreen', () => ({ ManifestScreen: () => <div>MANIFEST SCREEN</div> }))

const TITLE = 'LocationName, Gaslight > Starlight Service Station | Senior - L'
const HEADER = 'LECATIONNAME, GASLIGHT> STARLIGHT SERVICE STATION I SENIOR- L REP]'
const OTHER = 'Endgame, Patch City > Starlight Service Station | Senior - L'

const place = (id: string, name: string): Location => ({ ...LOCATIONS[0]!, id, name })
const PLACES = [...LOCATIONS, place('gaslight', 'Gaslight'), place('starlight', 'Starlight Service Station'), place('endgame', 'Endgame'), place('patch', 'Patch City')]

const settings = (autoAddClean: boolean) => ({
  logPath: null,
  channel: 'LIVE',
  costs: { ...DEFAULT_COSTS },
  lanEnabled: false,
  lanHttps: true,
  lanPort: 4787,
  capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean, autoScanOnAccept: true, shutterSound: true },
  reader: { provider: 'ocr' as const, claudeModel: 'm', claudeWorkspaceIdSet: false, openaiModel: null },
  logConfirm: 'ask' as const, guideShown: false, overlay: OVERLAY_SETTINGS, flight: FLIGHT_SETTINGS
})

const freight = (groups: GroupSpec[], id = 'F1', panels: Parameters<typeof freightRead>[1] = {}): ReadResult => ({
  id,
  at: '2026-11-27T12:00:00.000Z',
  engine: 'paddle',
  model: null,
  ms: 900,
  fields: { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] },
  matchedContractId: null,
  freight: freightRead(groups, panels)
})
const CLEAN = freight([{ title: HEADER, tiles: [[1, 24], [8, 32]] }])
const UNSURE = freight([{ title: HEADER, tiles: [[1, 16, false], [8, 32]] }], 'F2')

/** at the pickup, by the log, 5 minutes before the reads */
const HERE = { currentLocation: 'tressler', currentLocationSet: { origin: 'log' as const, at: '2026-11-27T11:55:00.000Z' } }
const world = {
  ...HERE,
  contracts: {
    G: contract({ id: 'G', title: TITLE, maxBoxSize: 32, objectives: [objective({ id: 'G:0', scuTotal: 280, pickup: 'tressler' })] }),
    P: contract({ id: 'P', title: OTHER, maxBoxSize: 32, objectives: [objective({ id: 'P:0', scuTotal: 400, pickup: 'tressler' })] })
  }
}

const mount = (over: Partial<BcaApi>, autoAdd = true, state: Parameters<typeof bcaApi>[1] = world): BcaApi => {
  const api = bcaApi({ settings: settings(autoAdd), locations: PLACES, ...over }, state)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}
const review = async (): Promise<HTMLElement> => {
  fireEvent.click(await screen.findByRole('button', { name: 'REVIEW' }))
  return screen.getByRole('dialog', { name: 'Freight review' })
}

beforeEach(() => vi.mocked(useBca).mockReset())

describe('freight reads in the app', () => {
  it('a clean read at the pickup records it on its own and says LOADED · 280 SCU · <contract>', async () => {
    const api = mount({ read: CLEAN, undoableRead: 'F1' })
    render(<App />)
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalledTimes(1))
    const [cmds, readId, opts] = vi.mocked(api.sendBatch).mock.calls[0]!
    expect(readId).toBe('F1')
    // applied by BCA on its own, not a tap: the server holds the stop work it moves past
    expect(opts).toEqual({ auto: true })
    expect(cmds).toEqual([
      expect.objectContaining({ type: 'cargo.pickedUp', objectiveId: 'G:0', legId: 'G:0~p0', scu: 280 }),
      { type: 'leg.setScu', origin: 'user', objectiveId: 'G:0', legId: 'G:0~p0', scu: 280 }
    ])
    expect(await screen.findByRole('status', { name: 'Freight loaded' })).toHaveTextContent(`LOADED · 280 SCU · ${TITLE}`)
    fireEvent.click(screen.getByRole('button', { name: 'OPEN' }))
    expect(api.openContractDetail).toHaveBeenCalledWith('G')
  })

  it('Esc closes the freight review as its × does, and does not open the BCA menu', async () => {
    // the first-run guide (a modal, guideShown false) would take the Esc first
    mount({ read: CLEAN, settings: { ...settings(true), guideShown: true } }, true, { ...world, currentLocation: 'seraphim' })
    render(<App />)
    await review()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Freight review' })).toBeNull()
    expect(screen.queryByRole('dialog', { name: 'BCA menu' })).toBeNull()
  })

  it('UNDO reverts exactly that read, which comes back to review', async () => {
    const api = mount({ read: CLEAN, undoableRead: 'F1' })
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'UNDO' }))
    await waitFor(() => expect(api.undo).toHaveBeenCalledWith('F1'))
    await waitFor(() => expect(api.restoreRead).toHaveBeenCalledWith(CLEAN))
  })

  it('away from the pickup, the same read waits for the review', async () => {
    const api = mount({ read: CLEAN }, true, { ...world, currentLocation: 'seraphim' })
    render(<App />)
    expect(await screen.findByRole('status', { name: 'Freight read' })).toBeInTheDocument()
    expect(api.sendBatch).not.toHaveBeenCalled()
    const dialog = await review()
    expect(within(dialog).getByText('THIS PICKUP IS NOT WHERE YOU ARE NOW — CHECK IT')).toBeInTheDocument()
  })

  it('with AUTO-ADD off, a clean read waits for the review', async () => {
    const api = mount({ read: CLEAN }, false)
    render(<App />)
    expect(await screen.findByRole('status', { name: 'Freight read' })).toHaveTextContent('FREIGHT READ · OCR · 0.9 s · 1 CONTRACT')
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  it('a contract banner CAPTURE that read the freight terminal waits for the review, whatever AUTO-ADD says (review #5)', async () => {
    const targeted = { ...CLEAN, target: { contractId: 'G', mode: 'apply' as const }, matchedContractId: 'G' }
    for (const autoAdd of [false, true]) {
      const api = mount({ read: targeted, ownRead: 'F1' }, autoAdd)
      const { unmount } = render(<App />)
      expect(await screen.findByRole('status', { name: 'Freight read' })).toBeInTheDocument()
      expect(api.sendBatch).not.toHaveBeenCalled()
      unmount()
    }
  })

  it('a size set in the review is taught only on CONFIRM', async () => {
    const api = mount({ read: UNSURE })
    render(<App />)
    const dialog = await review()
    expect(within(dialog).getByTestId('freight-amount')).toHaveTextContent('272 SCU')
    expect(within(dialog).getByTestId('freight-amount')).toHaveClass('amber')
    const tile = within(dialog).getByRole('button', { name: 'Tile 1' })
    expect(tile).toHaveClass('amber')
    fireEvent.click(tile)
    fireEvent.click(within(within(dialog).getByRole('group', { name: 'Box size of tile 1' })).getByRole('button', { name: '24' }))
    expect(within(dialog).getByTestId('freight-amount')).toHaveTextContent('280 SCU')
    expect(api.teachFreight).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'CONFIRM' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.sendBatch).mock.calls[0]![1]).toBe('F2')
    expect(vi.mocked(api.sendBatch).mock.calls[0]![0]).toContainEqual({ type: 'leg.setScu', origin: 'user', objectiveId: 'G:0', legId: 'G:0~p0', scu: 280 })
    await waitFor(() => expect(api.teachFreight).toHaveBeenCalledWith('F2', 0, 24))
  })

  it('CANCEL teaches nothing', async () => {
    const api = mount({ read: UNSURE })
    render(<App />)
    const dialog = await review()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tile 1' }))
    fireEvent.click(within(within(dialog).getByRole('group', { name: 'Box size of tile 1' })).getByRole('button', { name: '24' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'CANCEL' }))
    expect(api.teachFreight).not.toHaveBeenCalled()
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  it('a matched contract can always be changed, or skipped as NOT IN BCA', async () => {
    const api = mount({ read: UNSURE })
    render(<App />)
    const dialog = await review()
    fireEvent.click(within(dialog).getByRole('button', { name: 'CONTRACT · CHANGE' }))
    const picker = within(dialog).getByRole('group', { name: 'Choose the contract' })
    fireEvent.click(within(picker).getByRole('button', { name: 'NOT IN BCA / SKIP' }))
    expect(within(dialog).getByText('NOT IN BCA — NOT RECORDED')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'CONFIRM' })).toBeDisabled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'CONTRACT · CHANGE' }))
    fireEvent.click(within(within(dialog).getByRole('group', { name: 'Choose the contract' })).getByRole('button', { name: OTHER }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'CONFIRM' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ type: 'leg.setScu', objectiveId: 'P:0', scu: 272 })]), 'F2'))
  })

  it('a header that fits no contract says NOT IN BCA and is chosen in the review', async () => {
    const api = mount({ read: freight([{ title: 'UNREADABLE', tiles: [[1, 24], [8, 32]] }], 'F3') })
    render(<App />)
    const dialog = await review()
    expect(within(dialog).getByRole('heading', { name: 'NOT IN BCA?' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'CONFIRM' })).toBeDisabled()
    fireEvent.click(within(within(dialog).getByRole('group', { name: 'Choose the contract' })).getByRole('button', { name: TITLE }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'CONFIRM' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ type: 'leg.setScu', scu: 280 })]), 'F3'))
  })

  it('on a mismatch the review shows the tile sum and the terminal total, and the owner picks', async () => {
    const api = mount({ read: freight([{ panel: 'elevator', title: HEADER, tiles: [[1, 24], [8, 32]] }], 'F4', { elevator: { used: 264 } }) })
    render(<App />)
    const dialog = await review()
    expect(within(dialog).getByText('THE ELEVATOR SHOWS 264 SCU, THE TILES ADD UP TO 280')).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'USE ELEVATOR · 264 SCU' }))
    expect(within(dialog).getByTestId('freight-amount')).toHaveTextContent('264 SCU')
    fireEvent.click(within(dialog).getByRole('button', { name: 'CONFIRM' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ type: 'leg.setScu', scu: 264 })]), 'F4'))
  })

  it('a row of tiles under no header is prefilled with the contract above and noted, never applied on its own (I10)', async () => {
    const r = freight([{ title: HEADER, tiles: [[1, 24], [8, 32]] }, { title: null, tiles: [[2, 4]] }], 'F6')
    r.freight!.groups[1]!.continues = true
    const big = { ...world, contracts: { ...world.contracts, G: { ...world.contracts.G, objectives: [objective({ id: 'G:0', scuTotal: 300, pickup: 'tressler' })] } } }
    const api = mount({ read: r }, true, big)
    render(<App />)
    const dialog = await review()
    expect(api.sendBatch).not.toHaveBeenCalled()
    expect(within(dialog).getAllByRole('region')).toHaveLength(1)
    expect(within(dialog).getByRole('region', { name: TITLE })).toBeInTheDocument()
    expect(within(dialog).getByText('TILES UNDER NO HEADER — WRAPPED, OR A HEADER WAS MISSED? CHECK THEIR CONTRACT')).toBeInTheDocument()
    expect(within(dialog).getByTestId('freight-amount')).toHaveTextContent('288 SCU')
  })

  it('a read that arrives before the place list is never applied on its own', async () => {
    const api = mount({ read: CLEAN, locations: [] })
    render(<App />)
    expect(await screen.findByRole('status', { name: 'Freight read' })).toBeInTheDocument()
    expect(api.sendBatch).not.toHaveBeenCalled()
    const dialog = await review()
    expect(within(dialog).getByText('THE PLACE LIST HAD NOT ARRIVED — CHECK THE CONTRACTS')).toBeInTheDocument()
  })

  it('says which contracts CONFIRM will not record', async () => {
    mount({ read: freight([{ title: HEADER, tiles: [[1, 24], [8, 32]] }, { title: 'UNREADABLE', tiles: [[1, 1]] }], 'F5') })
    render(<App />)
    const dialog = await review()
    expect(within(dialog).getByText('NOT RECORDED BY CONFIRM')).toBeInTheDocument()
  })
})

describe('CALIBRATE FREIGHT TERMINAL', () => {
  it('saves the freight crop, not the contract crop', async () => {
    const api = mount({})
    const onBack = vi.fn()
    render(<CalibrateScreen target="freight" onBack={onBack} />)
    expect(screen.getByText(/CALIBRATE FREIGHT TERMINAL/)).toBeInTheDocument()
    const stage = await screen.findByTestId('calibrate-stage')
    await screen.findByAltText('Game frame')
    stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => ({}) })
    fireEvent.pointerDown(stage, { clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerMove(stage, { clientX: 60, clientY: 70, pointerId: 1 })
    fireEvent.pointerUp(stage, { clientX: 60, clientY: 70, pointerId: 1 })
    fireEvent.click(screen.getByRole('button', { name: 'SAVE' }))
    await waitFor(() => expect(api.updateSettings).toHaveBeenCalledWith({ capture: { freightCrop: expect.objectContaining({ x: 0.1, y: 0.1 }) } }))
  })
})
