import { useEffect, useState } from 'react'

/**
 * Hold cockpit: how far down from its positioned parent's top an overlay band reaches (offsetTop + offsetHeight, whole
 * px), followed through resizes (ResizeObserver; the band wraps, lines come and go). Pass the returned setter as the
 * band's `ref`. Undefined until the band is on screen.
 */
export function useBandHeight(): [number | undefined, (el: HTMLElement | null) => void] {
  const [el, setEl] = useState<HTMLElement | null>(null)
  const [height, setHeight] = useState<number | undefined>(undefined)
  useEffect(() => {
    if (!el) {
      setHeight(undefined)
      return
    }
    const measure = (): void => setHeight(Math.round(el.offsetTop + el.offsetHeight))
    measure()
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [el])
  return [height, setEl]
}
