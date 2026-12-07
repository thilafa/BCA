import { useRef, type AnimationEvent } from 'react'

/**
 * Remembers each cell's last state and whether its current state lit it (dark → lit), which plays the one-shot
 * animation; the flag drops when the state changes again or the animation ends. The state a cell has when first
 * seen never animates: opening the tab does not replay alarms already lit (the prototype's `booted`).
 */
export function useLit<S extends string>(): (id: string, state: S, lit: (s: S) => boolean) => boolean {
  const prev = useRef<Record<string, S>>({})
  const flags = useRef<Record<string, boolean>>({})
  return (id, state, isLit) => {
    const was = prev.current[id]
    if (was !== state) {
      flags.current[id] = was !== undefined && isLit(state) && !isLit(was)
      prev.current[id] = state
    }
    return flags.current[id] === true
  }
}

/** Drops the one-shot class once its animation ends. */
export const endAnimation = (cls: string) => (e: AnimationEvent<HTMLDivElement>) => e.currentTarget.classList.remove(cls)
