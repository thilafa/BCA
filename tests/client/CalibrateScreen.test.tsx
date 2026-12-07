import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { DEFAULT_COSTS } from '@core/plan/travel'
import type { PublicSettings } from '@shared/protocol'
import { cropFromDrag } from '../../src/client/components/cropRect'
import { CalibrateScreen } from '../../src/client/screens/CalibrateScreen'
import { useBca } from '../../src/client/BcaProvider'
import { bcaApi, FLIGHT_SETTINGS, OVERLAY_SETTINGS } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const settings = (crop: PublicSettings['capture']['crop'] = null): PublicSettings => ({
  logPath: null,
  channel: 'LIVE',
  costs: { ...DEFAULT_COSTS },
  lanEnabled: false,
  lanHttps: true,
  lanPort: 4787,
  capture: { displayId: null, crop, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: true, autoScanOnAccept: true, shutterSound: true },
  reader: { provider: 'ocr', claudeModel: 'm', claudeWorkspaceIdSet: false, openaiModel: null },
  logConfirm: 'ask', guideShown: false, overlay: OVERLAY_SETTINGS, flight: FLIGHT_SETTINGS
})

const mock = (over: Parameters<typeof bcaApi>[0] = {}): ReturnType<typeof bcaApi> => {
  const api = bcaApi({ settings: settings(), ...over })
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

/** a 1000 x 500 frame at (100, 50) on screen */
const FRAME = { left: 100, top: 50, width: 1000, height: 500, right: 1100, bottom: 550, x: 100, y: 50, toJSON: () => ({}) }

const drag = (from: [number, number], to: [number, number]): void => {
  const stage = screen.getByTestId('calibrate-stage')
  stage.getBoundingClientRect = () => FRAME as DOMRect
  fireEvent.pointerDown(stage, { clientX: from[0], clientY: from[1], pointerId: 1 })
  fireEvent.pointerMove(stage, { clientX: to[0], clientY: to[1], pointerId: 1 })
  fireEvent.pointerUp(stage, { clientX: to[0], clientY: to[1], pointerId: 1 })
}

beforeEach(() => vi.mocked(useBca).mockReset())

describe('cropFromDrag', () => {
  const frame = { left: 100, top: 50, width: 1000, height: 500 }
  it('turns a drag into fractions of the frame, in any direction', () => {
    const want = [0.1, 0.2, 0.3, 0.4]
    for (const [a, b] of [
      [{ x: 200, y: 150 }, { x: 500, y: 350 }],
      [{ x: 500, y: 350 }, { x: 200, y: 150 }]
    ] as const) {
      const c = cropFromDrag(a, b, frame)!
      expect([c.x, c.y, c.w, c.h].map((n, i) => Math.abs(n - want[i]!) < 1e-9)).toEqual([true, true, true, true])
    }
  })
  it('keeps the rectangle inside the frame and ignores a tap', () => {
    expect(cropFromDrag({ x: 600, y: 300 }, { x: 5000, y: 5000 }, frame)).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 })
    expect(cropFromDrag({ x: 600, y: 300 }, { x: 601, y: 301 }, frame)).toBeNull()
    expect(cropFromDrag({ x: 0, y: 0 }, { x: 9, y: 9 }, { left: 0, top: 0, width: 0, height: 0 })).toBeNull()
  })
})

describe('CalibrateScreen', () => {
  it('captures the frame on open and shows it', async () => {
    const api = mock()
    render(<CalibrateScreen onBack={() => {}} />)
    expect(await screen.findByRole('img', { name: 'Game frame' })).toHaveAttribute('src', 'data:image/png;base64,AAAA')
    expect(api.capturePreview).toHaveBeenCalledTimes(1)
  })

  it('a dragged rectangle is saved as fractions in one settings update, then it goes back', async () => {
    const api = mock()
    const onBack = vi.fn()
    render(<CalibrateScreen onBack={onBack} />)
    await screen.findByRole('img', { name: 'Game frame' })
    expect(screen.getByRole('button', { name: 'SAVE' })).toBeDisabled()
    drag([200, 150], [500, 350])
    expect(screen.getByTestId('crop-box')).toHaveStyle({ left: '10.00%', top: '20.00%', width: '30.00%', height: '40.00%' })
    fireEvent.click(screen.getByRole('button', { name: 'SAVE' }))
    await waitFor(() => expect(onBack).toHaveBeenCalled())
    expect(api.updateSettings).toHaveBeenCalledTimes(1)
    const crop = vi.mocked(api.updateSettings).mock.calls[0]![0].capture!.crop!
    expect(crop.x).toBeCloseTo(0.1)
    expect(crop.y).toBeCloseTo(0.2)
    expect(crop.w).toBeCloseTo(0.3)
    expect(crop.h).toBeCloseTo(0.4)
  })

  it('starts from the saved crop; there is no whole-frame option, since the whole frame is never read', async () => {
    mock({ settings: settings({ x: 0.5, y: 0.5, w: 0.25, h: 0.25 }) })
    render(<CalibrateScreen onBack={() => {}} />)
    await screen.findByRole('img', { name: 'Game frame' })
    expect(screen.getByTestId('crop-box')).toHaveStyle({ left: '50.00%' })
    expect(screen.queryByRole('button', { name: 'USE WHOLE FRAME' })).toBeNull()
  })

  it('without a saved crop it says no crop is set', async () => {
    mock()
    render(<CalibrateScreen onBack={() => {}} />)
    await screen.findByRole('img', { name: 'Game frame' })
    expect(screen.getByTestId('crop-readout')).toHaveTextContent('NO CROP SET')
  })

  it('with no frame shown, a drag on the empty stage sets nothing and SAVE stays off, even with a saved crop', async () => {
    const api = mock({ settings: settings({ x: 0.5, y: 0.5, w: 0.25, h: 0.25 }), capturePreview: vi.fn().mockRejectedValue(new Error('STAR CITIZEN WINDOW NOT FOUND')) })
    render(<CalibrateScreen onBack={() => {}} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('STAR CITIZEN WINDOW NOT FOUND')
    expect(screen.getByRole('button', { name: 'SAVE' })).toBeDisabled()
    drag([200, 150], [500, 350])
    expect(screen.getByTestId('crop-readout')).toHaveTextContent('CROP 50%, 50%')
    expect(screen.getByRole('button', { name: 'SAVE' })).toBeDisabled()
    expect(api.updateSettings).not.toHaveBeenCalled()
  })

  it('shows a failed capture and keeps SAVE off', async () => {
    mock({ capturePreview: vi.fn().mockRejectedValue(new Error('SET THE GAME TO BORDERLESS WINDOWED')) })
    render(<CalibrateScreen onBack={() => {}} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('SET THE GAME TO BORDERLESS WINDOWED')
    expect(screen.getByRole('button', { name: 'SAVE' })).toBeDisabled()
  })

  it('a LAN device is told to calibrate on the PC up front and never asks for a capture', () => {
    const api = mock({ local: false })
    render(<CalibrateScreen onBack={() => {}} />)
    expect(screen.getByRole('status')).toHaveTextContent('CALIBRATE ON THE PC RUNNING BCA')
    expect(api.capturePreview).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'SAVE' })).toBeNull()
    expect(screen.getByRole('button', { name: 'BACK TO SETTINGS' })).toBeInTheDocument()
  })
})
