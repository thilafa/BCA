import { describe, expect, it, vi } from 'vitest'
import { messageKeepOut } from '../../../src/client/components/map/messageKeepOut'

const rect = (left: number, top: number, width: number, height: number): DOMRect =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect

/** a map zone holding the message stack and, deeper, the canvas */
function zone(messages: number): { canvas: HTMLElement; stack: HTMLElement } {
  const root = document.createElement('div')
  root.className = 'route-map-zone'
  const stack = document.createElement('div')
  stack.className = 'route-messages'
  for (let i = 0; i < messages; i++) stack.appendChild(document.createElement('div'))
  const wrap = document.createElement('div')
  const canvas = document.createElement('canvas')
  wrap.appendChild(canvas)
  root.append(stack, wrap)
  stack.getBoundingClientRect = () => rect(112, 62, 460, 180)
  canvas.getBoundingClientRect = () => rect(114, 64, 800, 500)
  return { canvas, stack }
}

describe('messageKeepOut (route layout: the map cards keep out of the message stack)', () => {
  it("gives the stack's whole rectangle from the canvas's top left", () => {
    expect(messageKeepOut(zone(2).canvas)).toEqual({ left: -2, top: -2, right: 458, bottom: 178 })
  })

  it('reads the stack once per frame: later calls in the same tick reuse it, the next tick reads again', async () => {
    const { canvas, stack } = zone(1)
    const read = vi.spyOn(stack, 'getBoundingClientRect')
    const style = vi.spyOn(window, 'getComputedStyle')
    expect(messageKeepOut(canvas)).toEqual(messageKeepOut(canvas))
    messageKeepOut(canvas)
    expect(read).toHaveBeenCalledTimes(1)
    expect(style).toHaveBeenCalledTimes(1)
    await Promise.resolve()
    messageKeepOut(canvas)
    expect(read).toHaveBeenCalledTimes(2)
    style.mockRestore()
  })

  it('is null with no message, outside the Route screen, or without a canvas', () => {
    expect(messageKeepOut(zone(0).canvas)).toBeNull()
    expect(messageKeepOut(document.createElement('canvas'))).toBeNull()
    expect(messageKeepOut(null)).toBeNull()
  })

  it('is null while the stack is the portrait STOP DONE sheet (fixed over the body; the map is covered anyway)', () => {
    const { canvas, stack } = zone(1)
    stack.style.position = 'fixed'
    expect(messageKeepOut(canvas)).toBeNull()
  })
})
