import { createContext, useContext, type RefObject } from 'react'

/**
 * The one DOM element every drei `Html` label of the hold attaches to (its `portal`).
 *
 * Without it, Html attaches to `events.connected || gl.domElement.parentNode`, and `events.connected`
 * is set only once the canvas connects its events. A label mounted before that moves when it
 * re-renders (a ruler step change, the OFF-GRID pad appearing): its layout effect re-creates a React
 * root on the same element while the old root's unmount is still pending, and that unmount then throws
 * NotFoundError (removeChild), which blanks the 3D view. A fixed element keeps every label put.
 */
export const HtmlTarget = createContext<RefObject<HTMLElement | null> | undefined>(undefined)

/** the element Html labels attach to; undefined = drei's default */
export const useHtmlTarget = (): RefObject<HTMLElement> | undefined => useContext(HtmlTarget) as RefObject<HTMLElement> | undefined
