// Freight terminal reads in the app (Polish 2 §4.5): a clean read is recorded on its own with LOADED and UNDO;
// anything else is reviewed, where a tile's size is set (and taught) and CONFIRM records the amounts.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../../src/client/App'
import { useBca, type BcaApi } from '../../src/client/BcaProvider'
import { CalibrateScreen } from '../../src/client/screens/CalibrateScreen'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { ReadResult } from '@core/reader/types'
import { bcaApi, contract } from './bcaFixtures'
import { objective } from '../builders'
import { freightRead, type GroupSpec } from '../core/reader/freight/freightFixtures'

vi.mock('../../src/client/BcaProvider', async () => ({
  useBca: vi.fn(),
  BcaProvider: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('../../src/client/screens/ManifestScreen', () => ({ ManifestScreen: () => <div>MANIFEST SCREEN</div> }))

const TITLE = 'LocationName, Gaslight > Starlight Service Station | Senior - L'
const HEADER = 'LECATIONNAME, GASLIGHT> STARLIGHT SERVICE STATION I SENIOR- L REP]'

const settings = (autoAddClean: boolean) => ({
  logPath: null,
  channel: 'LIVE',
  costs: { ...DEFAULT_COSTS },
  lanEnabled: false,
  lanHttps: true,
  lanPort: 4787,
  capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean },
  reader: { provider: 'ocr' as const, claudeModel: 'm', claudeWorkspaceIdSet: false, openaiModel: null },
  logConfirm: 'ask' as const
})

const freight = (groups: GroupSpec[], id = 'F1'): ReadResult => ({
  id,
  at: '2026-11-27T12:00:00.000Z',
  engine: 'paddle',
  model: null,
  ms: 900,
  fields: { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] },
  matchedContractId: null,
  freight: freightRead(groups)
})
const CLEAN = freight([{ title: HEADER, tiles: [[1, 24], [8, 32]] }])
const UNSURE = freight([{ title: HEADER, tiles: [[1, 16, false], [8, 32]] }], 'F2')

const gaslight = { contracts: { G: contract({ id: 'G', title: TITLE, objectives: [objective({ id: 'G:0', scuTotal: 280, pickup: 'tressler' })] }) } }

const mount = (over: Partial<BcaApi>, autoAdd = true): BcaApi => {
  const api = bcaApi({ settings: settings(autoAdd), ...over }, gaslight)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

beforeEach(() => vi.mocked(useBca).mockReset())

describe('freight reads in the app', () => {
  it('a clean read records the pickup on its own and says LOADED · 280 SCU · <contract>', async () => {
    const api = mount({ read: CLEAN, undoableRead: 'F1' })
    render(<App />)
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalledTimes(1))
    const [cmds, readId] = vi.mocked(api.sendBatch).mock.calls[0]!
    expect(readId).toBe('F1')
    expect(cmds).toEqual([
      expect.objectContaining({ type: 'cargo.pickedUp', objectiveId: 'G:0', legId: 'G:0~p0', scu: 280 }),
      { type: 'leg.setScu', origin: 'user', objectiveId: 'G:0', legId: 'G:0~p0', scu: 280 }
    ])
    expect(await screen.findByRole('status', { name: 'Freight loaded' })).toHaveTextContent(`LOADED · 280 SCU · ${TITLE}`)
    expect(screen.queryByRole('button', { name: 'REVIEW' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'OPEN' }))
    expect(api.openContractDetail).toHaveBeenCalledWith('G')
  })

  it('UNDO reverts exactly that read, which comes back to review', async () => {
    const api = mount({ read: CLEAN, undoableRead: 'F1' })
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'UNDO' }))
    await waitFor(() => expect(api.undo).toHaveBeenCalledWith('F1'))
    await waitFor(() => expect(api.restoreRead).toHaveBeenCalledWith(CLEAN))
  })

  it('with AUTO-ADD off, a clean read waits for the review', async () => {
    const api = mount({ read: CLEAN }, false)
    render(<App />)
    expect(await screen.findByRole('status', { name: 'Freight read' })).toHaveTextContent('FREIGHT READ · OCR · 0.9 s · 1 CONTRACT')
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  it('an unsure size opens the review: the tile is amber, setting its size teaches it, CONFIRM records the amount', async () => {
    const api = mount({ read: UNSURE })
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'REVIEW' }))
    expect(api.sendBatch).not.toHaveBeenCalled()
    const dialog = screen.getByRole('dialog', { name: 'Freight review' })
    expect(within(dialog).getByTestId('freight-amount')).toHaveTextContent('272 SCU')
    expect(within(dialog).getByTestId('freight-amount')).toHaveClass('amber')
    const tile = within(dialog).getByRole('button', { name: 'Tile 1' })
    expect(tile).toHaveClass('amber')
    expect(tile).toHaveTextContent('X1 · 16 SCU')
    fireEvent.click(tile)
    fireEvent.click(within(within(dialog).getByRole('group', { name: 'Box size of tile 1' })).getByRole('button', { name: '24' }))
    expect(api.teachFreight).toHaveBeenCalledWith('F2', 0, 24)
    expect(within(dialog).getByTestId('freight-amount')).toHaveTextContent('280 SCU')
    expect(within(dialog).getByTestId('freight-amount')).not.toHaveClass('amber')
    fireEvent.click(within(dialog).getByRole('button', { name: 'CONFIRM' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalledTimes(1))
    const [cmds, readId] = vi.mocked(api.sendBatch).mock.calls[0]!
    expect(readId).toBe('F2')
    expect(cmds).toContainEqual({ type: 'leg.setScu', origin: 'user', objectiveId: 'G:0', legId: 'G:0~p0', scu: 280 })
  })

  it('a header that fits no contract is chosen in the review', async () => {
    const api = mount({ read: freight([{ title: 'UNREADABLE', tiles: [[1, 24], [8, 32]] }], 'F3') })
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'REVIEW' }))
    const dialog = screen.getByRole('dialog', { name: 'Freight review' })
    expect(within(dialog).getByRole('button', { name: 'CONFIRM' })).toBeDisabled()
    fireEvent.click(within(within(dialog).getByRole('group', { name: 'Choose the contract' })).getByRole('button', { name: TITLE }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'CONFIRM' }))
    await waitFor(() => expect(api.sendBatch).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ type: 'leg.setScu', scu: 280 })]), 'F3'))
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
