import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { Menu } from '../../src/client/nav/Menu'
import indexHtml from '../../src/client/index.html?raw'
import manifestJson from '../../src/client/public/manifest.webmanifest?raw'
import iconSvg from '../../src/client/public/icon.svg?raw'

const doc = document as unknown as Record<string, unknown>
let fsElement: Element | null

function setSupport(enabled: boolean | undefined): void {
  Object.defineProperty(document, 'fullscreenEnabled', { value: enabled, configurable: true })
}

const STATUS = { log: { connected: true, path: 'p' }, ship: 'Caterpillar', connected: true, stateError: null, warnings: [], offGrid: false, update: null, telemetry: null }

/** the BCA menu, open: its FULL SCREEN square is the full-screen control since the top band went */
function renderBand(): void {
  render(<Menu open onClose={() => {}} current="home" hudContext={null} status={STATUS} onGo={() => {}} onGuide={() => {}} onShip={() => {}} />)
}

describe('full-screen button', () => {
  let request: ReturnType<typeof vi.fn>
  let exit: ReturnType<typeof vi.fn>
  beforeEach(() => {
    fsElement = null
    request = vi.fn(() => Promise.resolve())
    exit = vi.fn(() => Promise.resolve())
    setSupport(true)
    Object.defineProperty(document, 'fullscreenElement', { get: () => fsElement, configurable: true })
    document.documentElement.requestFullscreen = request as never
    doc.exitFullscreen = exit
  })
  afterEach(() => {
    delete doc.fullscreenEnabled
    delete doc.fullscreenElement
    delete doc.exitFullscreen
  })

  it('requests full screen on the document element when pressed', () => {
    renderBand()
    fireEvent.click(screen.getByRole('button', { name: 'FULL SCREEN' }))
    expect(request).toHaveBeenCalledTimes(1)
    expect(exit).not.toHaveBeenCalled()
  })

  it('exits full screen on the second press', () => {
    renderBand()
    fireEvent.click(screen.getByRole('button', { name: 'FULL SCREEN' }))
    fsElement = document.documentElement
    act(() => void document.dispatchEvent(new Event('fullscreenchange')))
    fireEvent.click(screen.getByRole('button', { name: 'EXIT FULL SCREEN' }))
    expect(exit).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('is hidden when full screen is unsupported', () => {
    setSupport(false)
    renderBand()
    expect(screen.queryByRole('button', { name: /FULL SCREEN/ })).toBeNull()
  })

  it('is hidden inside the Electron window', () => {
    const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 Chrome/130 Electron/33.0.0 Safari/537.36')
    renderBand()
    expect(screen.queryByRole('button', { name: /FULL SCREEN/ })).toBeNull()
    ua.mockRestore()
  })

  it('has an icon-only button whose label follows fullscreenchange (e.g. a swipe out)', () => {
    renderBand()
    const btn = screen.getByRole('button', { name: 'FULL SCREEN' })
    expect(btn).toHaveTextContent('⛶')
    fsElement = document.documentElement
    act(() => void document.dispatchEvent(new Event('fullscreenchange')))
    expect(screen.getByRole('button', { name: 'EXIT FULL SCREEN' })).toBeInTheDocument()
    fsElement = null
    act(() => void document.dispatchEvent(new Event('fullscreenchange')))
    expect(screen.getByRole('button', { name: 'FULL SCREEN' })).toBeInTheDocument()
  })
})

describe('vendor-prefixed full screen (older Silk)', () => {
  let request: ReturnType<typeof vi.fn>
  let exit: ReturnType<typeof vi.fn>
  beforeEach(() => {
    fsElement = null
    request = vi.fn() // prefixed APIs return undefined, not a Promise
    exit = vi.fn()
    Object.defineProperty(document, 'fullscreenEnabled', { value: undefined, configurable: true })
    Object.defineProperty(document, 'webkitFullscreenEnabled', { value: true, configurable: true })
    Object.defineProperty(document, 'fullscreenElement', { value: undefined, configurable: true })
    Object.defineProperty(document, 'webkitFullscreenElement', { get: () => fsElement, configurable: true })
    ;(document.documentElement as unknown as Record<string, unknown>).requestFullscreen = undefined
    ;(document.documentElement as unknown as Record<string, unknown>).webkitRequestFullscreen = request
    doc.exitFullscreen = undefined
    doc.webkitExitFullscreen = exit
  })
  afterEach(() => {
    for (const k of ['fullscreenEnabled', 'webkitFullscreenEnabled', 'fullscreenElement', 'webkitFullscreenElement', 'exitFullscreen', 'webkitExitFullscreen']) delete doc[k]
    delete (document.documentElement as unknown as Record<string, unknown>).webkitRequestFullscreen
    delete (document.documentElement as unknown as Record<string, unknown>).requestFullscreen
  })

  it('shows the button, requests and exits through the prefixed APIs, and follows webkitfullscreenchange', () => {
    renderBand()
    fireEvent.click(screen.getByRole('button', { name: 'FULL SCREEN' }))
    expect(request).toHaveBeenCalledTimes(1)
    fsElement = document.documentElement
    act(() => void document.dispatchEvent(new Event('webkitfullscreenchange')))
    fireEvent.click(screen.getByRole('button', { name: 'EXIT FULL SCREEN' }))
    expect(exit).toHaveBeenCalledTimes(1)
  })
})

describe('web app manifest', () => {
  it('index.html links the manifest', () => {
    expect(indexHtml).toMatch(/<link[^>]+rel="manifest"[^>]+href="(\.\/)?manifest\.webmanifest"/)
  })
  it('fetches the manifest with credentials so the LAN cookie gate lets it through', () => {
    expect(indexHtml).toMatch(/<link[^>]+rel="manifest"[^>]+crossorigin="use-credentials"/)
  })
  it('declares a full-screen BCA app with the SVG icon and the 192/512 PNG icons of the app icon pipeline', () => {
    const m = JSON.parse(manifestJson)
    expect(m).toMatchObject({ name: 'BCA', short_name: 'BCA', display: 'fullscreen', background_color: '#0B0E10', theme_color: '#0B0E10' })
    expect(m.icons).toEqual([
      { src: 'icon.svg', type: 'image/svg+xml', sizes: 'any', purpose: 'any' },
      { src: 'icon-192.png', type: 'image/png', sizes: '192x192', purpose: 'any' },
      { src: 'icon-512.png', type: 'image/png', sizes: '512x512', purpose: 'any' }
    ])
    expect(iconSvg).toContain('<svg')
  })
})
