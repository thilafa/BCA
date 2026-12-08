import { Children, useEffect, useRef } from 'react'

/**
 * The Route screen's message stack (route layout spec): every variable message — the STOP DONE panel, errors, route
 * warnings, NOT ROUTED, log notes and the recalculation notice — over the map zone's top left, so no zone ever moves.
 * The wrapper lets pointer events through to the map; only the messages take them. Nothing renders without a message.
 */
export function RouteMessages({ children }: { children: React.ReactNode }): React.JSX.Element | null {
  if (Children.toArray(children).length === 0) return null
  return (
    <div className="route-messages" aria-live="polite">
      {children}
    </div>
  )
}

/** where STOP DONE is a sheet over the whole body (theme.css shows the backdrop only there) */
export const SHEET_QUERY = '(max-width: 899px)'

/**
 * The portrait STOP DONE sheet's backdrop, just before the message stack in the map zone. It dims the body and
 * swallows taps (CSS); while the sheet shows, everything behind it is `inert` too — the header, the side column and
 * the map — so the keyboard stays in the sheet as well. Wider, the backdrop is hidden and nothing is made inert.
 */
export function SheetBackdrop(): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const backdrop = ref.current
    const zone = backdrop?.parentElement
    const screen = zone?.closest('.route-screen')
    if (!backdrop || !zone || !screen || typeof matchMedia !== 'function') return
    const query = matchMedia(SHEET_QUERY)
    let behind: Element[] = []
    const release = (): void => {
      for (const el of behind) el.removeAttribute('inert')
      behind = []
    }
    const apply = (): void => {
      release()
      if (!query.matches) return
      const mapParts = Array.from(zone.children).filter((el) => el !== backdrop && !el.classList.contains('route-messages'))
      behind = [...Array.from(screen.querySelectorAll(':scope > .route-header, :scope > .route-body > .route-side')), ...mapParts]
      for (const el of behind) el.setAttribute('inert', '')
    }
    apply()
    query.addEventListener?.('change', apply)
    return () => {
      query.removeEventListener?.('change', apply)
      release()
    }
  }, [])
  return <div ref={ref} className="route-sheet-backdrop" />
}
