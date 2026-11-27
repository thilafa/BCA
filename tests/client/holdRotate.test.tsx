import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ShipHold } from '@core/hold/types'
import type { HoldSceneProps } from '../../src/client/components/hold/HoldCanvas'

// Polish 3: the always-visible TURN button is gone; ROTATE shows only while a box is dragged or selected, and the
// R key and a right-click (while dragging) turn the box.

vi.hoisted(() => {
  ;(globalThis as unknown as { process: { noDeprecation: boolean } }).process.noDeprecation = true
})

// the WebGL Canvas is a stand-in: the scene's props are recorded, so a test can play the scene's part
const fiber = vi.hoisted(() => ({ scenes: [] as HoldSceneProps[] }))
vi.mock('@react-three/fiber', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Canvas: ({ children }: { children: React.ReactNode }) => {
    const scene = (Array.isArray(children) ? children : [children]).find((c) => (c as { props?: { hold?: unknown } })?.props?.hold) as { props: HoldSceneProps }
    fiber.scenes.push(scene.props)
    return <canvas />
  }
}))
vi.mock('@react-three/drei', () => ({ Html: () => null, Edges: () => null, OrbitControls: () => null }))

const { default: HoldCanvas, ROTATE_LABEL } = await import('../../src/client/components/hold/HoldCanvas')

const hold: ShipHold = {
  ship: 'Test', totalScu: 128, loadableScu: 128, layout: 'sccargo', anchored: false,
  bays: [{ id: 'b1', name: 'Bay', x: 0, y: 0, z: 0, w: 4, l: 8, h: 4, scu: 128, maxSize: null, group: 0, autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0] }]
}
const props = { hold, placements: [], boxes: [], highlight: {}, dimOthers: false, view: 'iso' as const, onMoveBox: () => {} }
const scene = (): HoldSceneProps => fiber.scenes[fiber.scenes.length - 1]!
const rotate = () => screen.queryByRole('button', { name: ROTATE_LABEL })

beforeEach(() => {
  fiber.scenes = []
})

describe('rotating a moved box (Polish 3)', () => {
  it('there is no TURN button, and no ROTATE until a box is moved', () => {
    render(<HoldCanvas {...props} />)
    expect(screen.queryByRole('button', { name: /TURN/ })).toBeNull()
    expect(rotate()).toBeNull()
  })

  it('ROTATE shows while a box is selected or dragged, turns it, and goes (reset) when the move ends', () => {
    render(<HoldCanvas {...props} />)
    act(() => scene().onMoving?.(true))
    expect(rotate()).not.toBeNull()
    expect(scene().flip).toBe(false)
    fireEvent.pointerDown(rotate()!)
    expect(scene().flip).toBe(true)
    act(() => scene().onMoving?.(false))
    expect(rotate()).toBeNull()
    expect(scene().flip).toBe(false)
  })

  it('R turns the box only while one is being moved', () => {
    render(<HoldCanvas {...props} />)
    fireEvent.keyDown(window, { key: 'r' })
    expect(scene().flip).toBe(false)
    act(() => {
      scene().onMoving?.(true)
      scene().onDragChange?.(true)
    })
    fireEvent.keyDown(window, { key: 'r' })
    expect(scene().flip).toBe(true)
    fireEvent.keyDown(window, { key: 'R' })
    expect(scene().flip).toBe(false)
  })

  it('a right-click during a drag turns the box and opens no menu; outside a drag it does nothing', () => {
    render(<HoldCanvas {...props} />)
    const menu = (): boolean => fireEvent.contextMenu(window)
    expect(menu()).toBe(true)
    expect(scene().flip).toBe(false)
    act(() => {
      scene().onMoving?.(true)
      scene().onDragChange?.(true)
    })
    // fireEvent returns false when the default (the menu) was prevented
    expect(menu()).toBe(false)
    expect(scene().flip).toBe(true)
  })
})
