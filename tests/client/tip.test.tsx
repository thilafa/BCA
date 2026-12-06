import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { OPEN_DELAY_MS, Tip } from '../../src/client/help/Tip'
import { HELP } from '../../src/client/help/helpText'
import { placePopover } from '../../src/client/components/popoverPlacement'

const mouse = { pointerType: 'mouse' }
const touch = { pointerType: 'touch' }
const wait = (ms: number): void => act(() => void vi.advanceTimersByTime(ms))
const tip = (): HTMLElement | null => screen.queryByRole('tooltip')
/** the element says it is :focus-visible (a keyboard focus) or not; jsdom's own answer depends on earlier tests' events */
const focusVisible = (el: HTMLElement, visible = true): void => {
  const matches = el.matches.bind(el)
  vi.spyOn(el, 'matches').mockImplementation((s: string) => (s === ':focus-visible' ? visible : matches(s)))
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('Tip', () => {
  it('opens 2 s after a mouse enters and closes 100 ms after it leaves', () => {
    render(
      <Tip help="costs.stopCost">
        <span>Stop cost (Gm)</span>
      </Tip>
    )
    const anchor = screen.getByText('Stop cost (Gm)')
    fireEvent.pointerEnter(anchor, mouse)
    wait(OPEN_DELAY_MS - 1)
    expect(tip()).toBeNull()
    wait(1)
    const t = screen.getByRole('tooltip')
    expect(within(t).getByText('STOP COST')).toBeInTheDocument()
    expect(within(t).getByText(HELP['costs.stopCost'].body)).toBeInTheDocument()
    expect(within(t).getByText(HELP['costs.stopCost'].meta!)).toBeInTheDocument()
    fireEvent.pointerLeave(anchor, mouse)
    wait(99)
    expect(tip()).not.toBeNull()
    wait(1)
    expect(tip()).toBeNull()
  })

  it('keyboard focus opens at once and Escape closes', () => {
    render(
      <Tip help="log.resync" button>
        <button type="button">RESYNC LOG</button>
      </Tip>
    )
    const button = screen.getByRole('button', { name: 'RESYNC LOG' })
    focusVisible(button)
    fireEvent.focus(button)
    expect(tip()).not.toBeNull()
    // an open tip claims the Esc: the BCA menu leaves it alone
    expect(tip()).toHaveAttribute('data-esc-claim')
    fireEvent.keyDown(button, { key: 'Escape' })
    expect(tip()).toBeNull()
    fireEvent.blur(button)
    fireEvent.focus(button)
    expect(tip()).not.toBeNull()
    fireEvent.blur(button)
    expect(tip()).toBeNull()
  })

  it('I1: a focus that is not :focus-visible (the browser restoring focus, a mouse) opens no tip', () => {
    render(
      <Tip help="log.resync" button>
        <button type="button">RESYNC LOG</button>
      </Tip>
    )
    const button = screen.getByRole('button', { name: 'RESYNC LOG' })
    focusVisible(button, false)
    // long after any pointer: the old 500 ms rule took this for the keyboard
    wait(5000)
    fireEvent.focus(button)
    expect(tip()).toBeNull()
    fireEvent.blur(button)
    focusVisible(button, true)
    fireEvent.focus(button)
    expect(tip()).not.toBeNull()
  })

  it('I1: without :focus-visible support, a focus long after a pointerdown still counts as the keyboard', () => {
    render(
      <Tip help="log.resync" button>
        <button type="button">RESYNC LOG</button>
      </Tip>
    )
    const button = screen.getByRole('button', { name: 'RESYNC LOG' })
    const matches = button.matches.bind(button)
    vi.spyOn(button, 'matches').mockImplementation((s: string) => {
      if (s === ':focus-visible') throw new SyntaxError('unknown pseudo-class')
      return matches(s)
    })
    fireEvent.pointerDown(button, mouse)
    fireEvent.focus(button)
    expect(tip()).toBeNull()
    fireEvent.blur(button)
    wait(1000)
    fireEvent.focus(button)
    expect(tip()).not.toBeNull()
  })

  it('I1: a button last touched by a finger never opens its tip on focus (the tablet getting focus back)', () => {
    render(
      <Tip help="route.stopDone" button>
        <button type="button">STOP DONE</button>
      </Tip>
    )
    const button = screen.getByRole('button', { name: 'STOP DONE' })
    fireEvent.pointerDown(button, touch)
    fireEvent.pointerUp(button, touch)
    fireEvent.click(button)
    wait(5000)
    // the browser re-focuses the active element, and says it is :focus-visible
    focusVisible(button)
    fireEvent.focus(button)
    expect(tip()).toBeNull()
  })

  it('M3: Enter or Space on a focused button closes its tip and still reaches the button', () => {
    const onKeyDown = vi.fn()
    render(
      <Tip help="log.resync" button>
        <button type="button" onKeyDown={onKeyDown}>
          RESYNC LOG
        </button>
      </Tip>
    )
    const button = screen.getByRole('button', { name: 'RESYNC LOG' })
    focusVisible(button)
    for (const key of ['Enter', ' ']) {
      fireEvent.focus(button)
      expect(tip()).not.toBeNull()
      // not prevented: the browser still turns the key into the button's click
      expect(fireEvent.keyDown(button, { key })).toBe(true)
      expect(tip()).toBeNull()
      fireEvent.blur(button)
    }
    expect(onKeyDown).toHaveBeenCalledTimes(2)
  })

  it('an open tip follows its anchor when the anchor moves', () => {
    render(
      <Tip help="earn.scope.today">
        <span>TODAY</span>
      </Tip>
    )
    const label = screen.getByText('TODAY')
    const anchor = label.parentElement!
    let at = rect(100, 400, 60, 17)
    vi.spyOn(anchor, 'getBoundingClientRect').mockImplementation(() => at)
    fireEvent.pointerEnter(label, mouse)
    wait(OPEN_DELAY_MS)
    const t = screen.getByRole('tooltip')
    const placed = (): number => parseFloat(t.style.top)
    expect(placed()).toBe(400 + 17 + 6)
    // a scroll that fired no scroll event on the document moves the anchor under the open tip
    at = rect(100, 200, 60, 17)
    wait(20)
    expect(placed()).toBe(200 + 17 + 6)
    expect(tip()).toBe(t)
  })

  it('a mouse click on a button opens no tip and closes an open one', () => {
    const onClick = vi.fn()
    render(
      <Tip help="log.resync" button>
        <button type="button" onClick={onClick}>
          RESYNC LOG
        </button>
      </Tip>
    )
    const button = screen.getByRole('button', { name: 'RESYNC LOG' })
    fireEvent.pointerEnter(button, mouse)
    wait(OPEN_DELAY_MS)
    expect(tip()).not.toBeNull()
    fireEvent.pointerDown(button, mouse)
    fireEvent.focus(button)
    fireEvent.pointerUp(button, mouse)
    fireEvent.click(button)
    wait(1000)
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(tip()).toBeNull()
  })

  it('links the anchor to the tip', () => {
    render(
      <Tip help="log.resync" button>
        <button type="button">RESYNC LOG</button>
      </Tip>
    )
    const button = screen.getByRole('button', { name: 'RESYNC LOG' })
    expect(button).not.toHaveAttribute('aria-describedby')
    focusVisible(button)
    fireEvent.focus(button)
    const t = screen.getByRole('tooltip')
    expect(t.id).not.toBe('')
    expect(button).toHaveAttribute('aria-describedby', t.id)
    expect(screen.getByRole('button', { name: 'RESYNC LOG' })).toBe(button)
    expect(button.parentElement).toHaveAttribute('data-help', 'log.resync')
  })

  it('a disabled button still shows its tip on hover', () => {
    render(
      <Tip help="lan.port" button>
        <button type="button" disabled>
          PORT 4787
        </button>
      </Tip>
    )
    fireEvent.pointerEnter(screen.getByRole('button', { name: 'PORT 4787' }), mouse)
    wait(OPEN_DELAY_MS)
    expect(within(screen.getByRole('tooltip')).getByText('PORT')).toBeInTheDocument()
  })

  it('a touch tap on a label toggles the tip', () => {
    render(
      <Tip help="earn.scope.today">
        <span>TODAY</span>
      </Tip>
    )
    const label = screen.getByText('TODAY')
    const tap = (): void => {
      fireEvent.pointerEnter(label, touch)
      fireEvent.pointerDown(label, touch)
      fireEvent.pointerUp(label, touch)
      fireEvent.pointerLeave(label, touch)
      fireEvent.click(label)
    }
    tap()
    expect(tip()).not.toBeNull()
    wait(1000)
    expect(tip()).not.toBeNull()
    tap()
    expect(tip()).toBeNull()
    wait(1000)
    expect(tip()).toBeNull()
  })

  it('a touch tap on a button anchor fires onClick once and opens no tip', () => {
    const onClick = vi.fn()
    render(
      <Tip help="route.stopDone" button>
        <button type="button" onClick={onClick}>
          STOP DONE
        </button>
      </Tip>
    )
    const button = screen.getByRole('button', { name: 'STOP DONE' })
    fireEvent.pointerEnter(button, touch)
    fireEvent.pointerDown(button, touch)
    fireEvent.focus(button)
    fireEvent.pointerUp(button, touch)
    fireEvent.pointerLeave(button, touch)
    fireEvent.click(button)
    wait(1000)
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(tip()).toBeNull()
  })

  it('a touch tap on a disabled button anchor toggles its tip', () => {
    const onClick = vi.fn()
    render(
      <Tip help="lan.port" button>
        <button type="button" disabled onClick={onClick}>
          PORT 4787
        </button>
      </Tip>
    )
    // the disabled button takes no pointer events (pointer-events: none), so the tap lands on the wrapper
    const wrapper = screen.getByRole('button', { name: 'PORT 4787' }).parentElement!
    const tap = (): void => {
      fireEvent.pointerDown(wrapper, touch)
      fireEvent.pointerUp(wrapper, touch)
      fireEvent.click(wrapper)
    }
    tap()
    expect(within(screen.getByRole('tooltip')).getByText('PORT')).toBeInTheDocument()
    wait(1000)
    expect(tip()).not.toBeNull()
    tap()
    expect(tip()).toBeNull()
    expect(onClick).not.toHaveBeenCalled()
  })

  it('a click inside an open tip does not reach the anchor or its ancestors', () => {
    const onClick = vi.fn()
    const onPointerDown = vi.fn()
    const onMouseDown = vi.fn()
    const onKeyDown = vi.fn()
    render(
      <div onClick={onClick} onPointerDown={onPointerDown} onMouseDown={onMouseDown} onKeyDown={onKeyDown}>
        <Tip help="earn.toggle">
          <span>EARNINGS</span>
        </Tip>
      </div>
    )
    const label = screen.getByText('EARNINGS')
    fireEvent.pointerEnter(label, mouse)
    wait(OPEN_DELAY_MS)
    const t = screen.getByRole('tooltip')
    fireEvent.pointerDown(t, mouse)
    fireEvent.mouseDown(t)
    fireEvent.click(t)
    fireEvent.keyDown(t, { key: 'a' })
    expect(onClick).not.toHaveBeenCalled()
    expect(onPointerDown).not.toHaveBeenCalled()
    expect(onMouseDown).not.toHaveBeenCalled()
    expect(onKeyDown).not.toHaveBeenCalled()
    expect(tip()).not.toBeNull()
  })

  it('only one tip is open at a time', () => {
    render(
      <>
        <Tip help="earn.scope.today">
          <span>TODAY</span>
        </Tip>
        <Tip help="earn.history">
          <span>HISTORY</span>
        </Tip>
      </>
    )
    fireEvent.pointerEnter(screen.getByText('TODAY'), mouse)
    wait(OPEN_DELAY_MS)
    expect(within(screen.getByRole('tooltip')).getByText(HELP['earn.scope.today'].body)).toBeInTheDocument()
    fireEvent.pointerEnter(screen.getByText('HISTORY'), mouse)
    wait(OPEN_DELAY_MS)
    const tips = screen.getAllByRole('tooltip')
    expect(tips).toHaveLength(1)
    expect(within(tips[0]).getByText(HELP['earn.history'].body)).toBeInTheDocument()
  })

  it('outside pointerdown and scroll close an open tip', () => {
    render(
      <div>
        <Tip help="earn.scope.today">
          <span>TODAY</span>
        </Tip>
        <div data-testid="elsewhere" />
      </div>
    )
    const label = screen.getByText('TODAY')
    const hover = (): void => {
      fireEvent.pointerLeave(label, mouse)
      fireEvent.pointerEnter(label, mouse)
      wait(OPEN_DELAY_MS)
    }
    hover()
    fireEvent.pointerDown(screen.getByRole('tooltip'), mouse)
    expect(tip()).not.toBeNull()
    fireEvent.pointerDown(screen.getByTestId('elsewhere'), mouse)
    expect(tip()).toBeNull()
    hover()
    expect(tip()).not.toBeNull()
    fireEvent.scroll(screen.getByTestId('elsewhere'))
    expect(tip()).toBeNull()
  })
})

const rect = (left: number, top: number, width: number, height: number): DOMRect =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect
const view = { width: 800, height: 600 }
const pop = { width: 320, height: 120 }

describe('placePopover', () => {
  it('opens below the anchor, left-aligned', () => {
    expect(placePopover(rect(100, 50, 80, 20), pop, view, 'left')).toEqual({ top: 76, left: 100, above: false })
  })

  it('flips above an anchor near the bottom of the view', () => {
    const p = placePopover(rect(100, 540, 80, 20), pop, view, 'left')
    expect(p.above).toBe(true)
    expect(p.top).toBe(540 - 6 - 120)
  })

  it('clamps an anchor at x = 780 inside the right edge', () => {
    const p = placePopover(rect(780, 50, 16, 20), pop, view, 'left')
    expect(p.left).toBeLessThanOrEqual(800 - pop.width - 8)
  })

  it('right-aligns to the anchor for align right', () => {
    expect(placePopover(rect(400, 50, 80, 20), pop, view, 'right').left).toBe(480 - 320)
  })

  it('never places anything under 8 px', () => {
    const tiny = { width: 200, height: 100 }
    for (const a of [rect(-50, -50, 10, 10), rect(0, 90, 10, 10), rect(2, 2, 10, 10)]) {
      for (const align of ['left', 'right'] as const) {
        const p = placePopover(a, pop, tiny, align)
        expect(p.left).toBeGreaterThanOrEqual(8)
        expect(p.top).toBeGreaterThanOrEqual(8)
      }
    }
  })
})

describe('Tip block', () => {
  it('block makes the anchor fill its row', () => {
    render(
      <Tip help="log.resync" button block>
        <button type="button">RESYNC LOG</button>
      </Tip>
    )
    expect(screen.getByRole('button').parentElement).toHaveClass('tip-anchor', 'block')
  })
})
