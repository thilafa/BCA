import { Children } from 'react'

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
