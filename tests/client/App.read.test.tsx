import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../../src/client/App'
import { useBca } from '../../src/client/BcaProvider'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { bcaApi } from './bcaFixtures'
import { read } from './readFixtures'

vi.mock('../../src/client/BcaProvider', async () => ({
  useBca: vi.fn(),
  BcaProvider: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('../../src/client/screens/ManifestScreen', () => ({ ManifestScreen: () => <div>MANIFEST SCREEN</div> }))

const SETTINGS = {
  logPath: null,
  channel: 'LIVE',
  costs: { ...DEFAULT_COSTS },
  lanEnabled: false,
  capture: { displayId: null, crop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true },
  reader: { provider: 'ocr' as const, claudeModel: 'm', openaiModel: null }
}

beforeEach(() => vi.mocked(useBca).mockReset())

describe('App read flow', () => {
  it('SCAN reads once; a result shows the banner and REVIEW opens Quick Fix prefilled; nothing is applied', async () => {
    const api = bcaApi({ read: read({ fields: { ...read().fields, reward: 250000 } }) })
    vi.mocked(useBca).mockReturnValue(api)
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'SCAN' }))
    await waitFor(() => expect(api.readNow).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('status', { name: 'Screen read' })).toHaveTextContent('MATCHED CX-2291')
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    expect(await screen.findByRole('dialog', { name: 'Fix contract CX-2291' })).toBeInTheDocument()
    expect(screen.getByLabelText('Reward')).toHaveValue('250000')
    expect(api.sendBatch).not.toHaveBeenCalled()
    expect(api.send).not.toHaveBeenCalled()
  })

  it('a read of an unknown contract opens a new contract draft', () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ read: read({ matchedContractId: null }) }))
    render(<App />)
    expect(screen.getByRole('status', { name: 'Screen read' })).toHaveTextContent('NEW CONTRACT')
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    expect(screen.getByRole('dialog', { name: 'New contract' })).toBeInTheDocument()
  })

  it('DISMISS drops the banner through the connection', () => {
    const api = bcaApi({ read: read() })
    vi.mocked(useBca).mockReturnValue(api)
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'DISMISS' }))
    expect(api.dismissRead).toHaveBeenCalledTimes(1)
  })

  it('a refused scan with no read result shows the reason in red', async () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ readNow: vi.fn().mockResolvedValue({ ok: false, error: 'SCREEN READING IS NOT AVAILABLE' }) }))
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'SCAN' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('SCREEN READING IS NOT AVAILABLE')
  })

  it('the Settings CALIBRATE button opens the calibration screen (a LAN device is told to use the PC)', async () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ local: false, settings: SETTINGS }))
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'SETTINGS' }))
    fireEvent.click(screen.getByRole('button', { name: 'CALIBRATE' }))
    expect(await screen.findByText('CALIBRATE ON THE PC RUNNING BCA')).toBeInTheDocument()
  })
})
