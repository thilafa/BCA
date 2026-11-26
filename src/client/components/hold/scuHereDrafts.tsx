import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { AppState } from '@core/model/types'

/**
 * SCU HERE? amounts the owner typed and has not confirmed yet, by leg id. Kept app-wide (MP-R27), so
 * they survive leaving the Hold screen and the Route screen's STOP DONE records them too; forgotten
 * once the leg is confirmed or its stop completes (`forget`), or its amount is no longer asked (known,
 * collected or gone, e.g. recorded on another device).
 */
export interface ScuHereDrafts {
  typed: Readonly<Record<string, number>>
  type(legId: string, scu: number): void
  forget(legIds: readonly string[]): void
}

const DraftsContext = createContext<ScuHereDrafts | null>(null)

/** a leg whose amount SCU HERE? can still ask: on a contract, unknown, nothing collected */
function stillAsked(state: AppState, legId: string): boolean {
  for (const c of Object.values(state.contracts)) {
    for (const o of c.objectives) {
      const l = o.pickups.find((x) => x.id === legId)
      if (l) return l.scu === null && (state.collected[legId] ?? 0) === 0
    }
  }
  return false
}

function useDraftState(state: AppState | null): ScuHereDrafts {
  const [typed, setTyped] = useState<Record<string, number>>({})
  const type = useCallback((legId: string, scu: number) => setTyped((t) => ({ ...t, [legId]: scu })), [])
  const forget = useCallback(
    (legIds: readonly string[]) =>
      setTyped((t) => {
        const rest = Object.fromEntries(Object.entries(t).filter(([id]) => !legIds.includes(id)))
        return Object.keys(rest).length === Object.keys(t).length ? t : rest
      }),
    []
  )
  // drop the amounts of legs no longer asked (recorded here or on another device)
  useEffect(() => {
    if (state) forget(Object.keys(typed).filter((id) => !stillAsked(state, id)))
  }, [state, typed, forget])
  return useMemo(() => ({ typed, type, forget }), [typed, type, forget])
}

/** Shares the typed SCU HERE? amounts across screens (the app shell). */
export function ScuHereDraftsProvider({ state, children }: { state: AppState | null; children: ReactNode }): React.JSX.Element {
  return <DraftsContext.Provider value={useDraftState(state)}>{children}</DraftsContext.Provider>
}

/** The app-wide typed amounts; a screen rendered alone keeps its own. */
export function useScuHereDrafts(state: AppState | null): ScuHereDrafts {
  const shared = useContext(DraftsContext)
  const own = useDraftState(shared ? null : state)
  return shared ?? own
}
