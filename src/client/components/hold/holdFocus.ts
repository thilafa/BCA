// What the hold screen points at in 3D from its lists, destination legend and cargo chips: a hovered row or chip
// brightens its boxes while the pointer stays; a selected one is pinned (its boxes bright, the rest faded) until unpinned.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useEscClaim } from '../../nav/escClaim'

/**
 * What a list row or a chip stands for: a destination, a commodity (by its `commodityKey`; empty: unknown cargo), a
 * list group, one box, or the objectives a done stop loaded (SHOW IN HOLD, past stops §5.3).
 */
export type Focus =
  | { kind: 'dest'; destId: string | null }
  | { kind: 'cargo'; commodity: string }
  | { kind: 'group'; side: 'unload' | 'load'; key: string }
  | { kind: 'box'; boxId: string }
  | { kind: 'stop'; objectiveIds: string[] }

export const sameFocus = (a: Focus | null, b: Focus | null): boolean => JSON.stringify(a) === JSON.stringify(b)

export interface HoldFocus {
  /** the one pinned row or chip, shared by the lists, the legend and the cargo chips */
  pin: Focus | null
  /** the row or chip under the mouse */
  hover: Focus | null
  /** pins `f`, or unpins it when it is the pin (a second click); another pin moves here */
  togglePin: (f: Focus) => void
  setPin: (f: Focus | null) => void
  /** the pointer entered `f`; a finger never hovers, and nothing does while a box is dragged */
  hoverOn: (f: Focus, pointerType: string) => void
  /** the pointer left `f` */
  hoverOff: (f: Focus) => void
  /** a box is being dragged in 3D: hovers are dropped meanwhile */
  setDragging: (dragging: boolean) => void
}

/** The hold screen's hover and pin; Esc unpins. */
export function useHoldFocus(): HoldFocus {
  const [pin, setPin] = useState<Focus | null>(null)
  const [hover, setHover] = useState<Focus | null>(null)
  const dragging = useRef(false)
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setPin(null)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  // while pinned, Esc unpins: the BCA menu leaves it alone
  useEscClaim(pin !== null)
  const togglePin = useCallback((f: Focus) => setPin((p) => (sameFocus(p, f) ? null : f)), [])
  const hoverOn = useCallback((f: Focus, pointerType: string) => {
    if (pointerType === 'touch' || dragging.current) return
    setHover(f)
  }, [])
  const hoverOff = useCallback((f: Focus) => setHover((h) => (sameFocus(h, f) ? null : h)), [])
  const setDragging = useCallback((d: boolean) => {
    dragging.current = d
    if (d) setHover(null)
  }, [])
  return { pin, hover, togglePin, setPin, hoverOn, hoverOff, setDragging }
}
