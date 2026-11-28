import { cloneElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { placePopover } from '../components/popoverPlacement'
import { HELP, type HelpId } from './helpText'

const OPEN_DELAY_MS = 300
const CLOSE_DELAY_MS = 100
/** a focus this soon after a pointerdown on the anchor came from that pointer, not the keyboard */
const POINTER_FOCUS_MS = 500

/** closes the tip that is open now, so only one is open across the app */
let closeOpen: (() => void) | null = null

interface Placement {
  top: number
  left: number
  above: boolean
  /** the arrow's x inside the tip, pointing at the anchor */
  arrow: number
}

/**
 * A help tip for one anchor: a label (dotted underline) or, with `button`, a button.
 * Mouse: opens 300 ms after entering, closes 100 ms after leaving (moving onto the tip keeps it open).
 * Keyboard: opens at once on a keyboard focus; blur or Esc closes it.
 * Touch: a tap on a label toggles it; a button shows no tip, so its tap acts as before.
 * The wrapping span takes the events, so a disabled button inside still explains itself.
 */
export function Tip({
  help,
  children,
  button = false,
  block = false
}: {
  help: HelpId
  children: React.ReactElement
  button?: boolean
  /** the anchor fills its row (a full-width button in a column) instead of shrinking to its content */
  block?: boolean
}): React.JSX.Element {
  const id = useId()
  const anchor = useRef<HTMLSpanElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastPointer = useRef<{ type: string; at: number } | null>(null)
  const [open, setOpen] = useState(false)
  const [place, setPlace] = useState<Placement | null>(null)

  const clearTimer = useCallback((): void => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }, [])
  const close = useCallback((): void => {
    clearTimer()
    setOpen(false)
  }, [clearTimer])
  const later = (ms: number, next: boolean): void => {
    clearTimer()
    timer.current = setTimeout(() => {
      timer.current = null
      setOpen(next)
    }, ms)
  }
  useEffect(() => clearTimer, [clearTimer])

  useEffect(() => {
    if (!open) return
    if (closeOpen && closeOpen !== close) closeOpen()
    closeOpen = close
    const outside = (e: Event): void => {
      const target = e.target as Node
      if (!anchor.current?.contains(target) && !pop.current?.contains(target)) close()
    }
    const escape = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('scroll', close, true)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('scroll', close, true)
      document.removeEventListener('keydown', escape)
      if (closeOpen === close) closeOpen = null
    }
  }, [open, close])

  useLayoutEffect(() => {
    if (!open || !anchor.current || !pop.current) return setPlace(null)
    const a = anchor.current.getBoundingClientRect()
    const p = pop.current.getBoundingClientRect()
    const { top, left, above } = placePopover(a, p, { width: window.innerWidth, height: window.innerHeight }, 'left')
    const arrow = Math.max(12, Math.min(a.left + Math.min(a.width / 2, 22) - left, p.width - 12))
    setPlace({ top, left, above, arrow })
  }, [open])

  // the tip is a React child of the anchor (through the portal), so its events bubble here too
  const inTip = (e: React.SyntheticEvent): boolean => !!pop.current?.contains(e.target as Node)
  // a disabled button does nothing when tapped, so on touch it behaves like a label and explains itself
  const actsAsButton = (): boolean => button && !anchor.current?.querySelector(':disabled')

  const handlers = {
    onPointerEnter: (e: React.PointerEvent): void => {
      if (e.pointerType === 'touch') return
      if (open) clearTimer()
      else later(OPEN_DELAY_MS, true)
    },
    onPointerLeave: (e: React.PointerEvent): void => {
      if (e.pointerType === 'touch') return
      if (open) later(CLOSE_DELAY_MS, false)
      else clearTimer()
    },
    onPointerDown: (e: React.PointerEvent): void => {
      if (inTip(e)) return
      lastPointer.current = { type: e.pointerType, at: Date.now() }
      // a click on a button clicks it and closes its tip
      if (actsAsButton()) close()
    },
    onClick: (e: React.MouseEvent): void => {
      if (inTip(e) || actsAsButton() || lastPointer.current?.type !== 'touch') return
      clearTimer()
      setOpen((o) => !o)
    },
    onFocus: (e: React.FocusEvent): void => {
      if (inTip(e)) return
      const p = lastPointer.current
      if (p && Date.now() - p.at < POINTER_FOCUS_MS) return
      clearTimer()
      setOpen(true)
    },
    onBlur: (e: React.FocusEvent): void => {
      if (anchor.current?.contains(e.relatedTarget as Node | null)) return
      close()
    }
  }

  const entry = HELP[help]
  const child = children as React.ReactElement<{ 'aria-describedby'?: string }>
  const describedBy = [child.props['aria-describedby'], open ? id : undefined].filter(Boolean).join(' ') || undefined
  // the portal keeps the tip in the anchor's React tree: its clicks and keys must not reach the anchor's
  // ancestors (a clickable bar, card or drag surface)
  const stop = (e: React.SyntheticEvent): void => e.stopPropagation()
  const style = place
    ? ({ top: place.top, left: place.left, '--tip-arrow': `${place.arrow}px` } as React.CSSProperties)
    : { top: 0, left: 0, visibility: 'hidden' as const }

  return (
    <span
      ref={anchor}
      className={`tip-anchor${button ? '' : ' has-tip'}${block ? ' block' : ''}`}
      data-help={help}
      data-open={open ? '' : undefined}
      {...handlers}
    >
      {cloneElement(child, { 'aria-describedby': describedBy })}
      {open &&
        createPortal(
          <div
            ref={pop}
            role="tooltip"
            id={id}
            className="tip"
            data-above={place?.above ? '' : undefined}
            style={style}
            onPointerDown={stop}
            onMouseDown={stop}
            onClick={stop}
            onKeyDown={stop}
          >
            <p className="tip-title">{entry.title}</p>
            <p className="tip-body">{entry.body}</p>
            {entry.meta && <p className="tip-meta">{entry.meta}</p>}
          </div>,
          document.body
        )}
    </span>
  )
}
