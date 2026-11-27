import { useEffect, useLayoutEffect, useRef, useState } from 'react'

export interface LabelPopover {
  /** attach to the element the popover is anchored to (its outside-tap boundary) */
  root: React.RefObject<HTMLSpanElement | null>
  setOpen: (open: boolean) => void
  /** the popover element while open, else false */
  popover: React.ReactNode
}

/**
 * A label popover (hover, or tap): fixed to the viewport so no scroll container clips it,
 * right-aligned to the anchor and clamped on screen; an outside tap or a scroll dismisses it.
 */
export function useLabelPopover(label: string): LabelPopover {
  const root = useRef<HTMLSpanElement>(null)
  const pop = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  useEffect(() => {
    if (!open) return
    const outside = (e: Event): void => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const close = (): void => setOpen(false)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('scroll', close, true)
    }
  }, [open])
  useLayoutEffect(() => {
    if (!open || !root.current || !pop.current) return setPos(null)
    const a = root.current.getBoundingClientRect()
    const p = pop.current.getBoundingClientRect()
    const margin = 8
    const left = Math.max(margin, Math.min(a.right - p.width, window.innerWidth - p.width - margin))
    const below = a.bottom + 6
    const top = Math.max(margin, below + p.height > window.innerHeight - margin ? a.top - 6 - p.height : below)
    // measured at top/left 0, the popover sits at its containing block's origin: the viewport, or a
    // transformed ancestor (a map card or tooltip follows its place with a transform)
    setPos({ top: top - p.top, left: left - p.left })
  }, [open])
  const popover = open && (
    <span ref={pop} className="elevator-popover" role="tooltip" style={pos ?? { top: 0, left: 0, visibility: 'hidden' }}>
      {label}
    </span>
  )
  return { root, setOpen, popover }
}
