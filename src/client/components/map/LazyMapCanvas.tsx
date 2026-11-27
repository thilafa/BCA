import { lazy, Suspense, useEffect, useState } from 'react'
import type { MapCanvasProps } from './MapCanvas'
import { MapLoading } from './MapLoading'

let chunk: Promise<typeof import('./MapCanvas')> | null = null

/**
 * Loads (once) the map canvas chunk: three, react-three-fiber and drei. Called in idle time after the
 * app starts, so the Route screen opens warm; the lazy component below shares the same promise.
 */
export function preloadMapCanvas(): Promise<typeof import('./MapCanvas')> {
  // three is large: it stays out of the main chunk
  // a failed load (a dropped connection) is tried again next time
  chunk ??= import('./MapCanvas').catch((e: unknown) => {
    chunk = null
    throw e
  })
  return chunk
}

const MapCanvas = lazy(preloadMapCanvas)

/**
 * M7: the app-start preload runs where it helps and costs little: a device with a fine pointer (the PC)
 * and WebGL. A touch-only tablet would spend its first seconds downloading and evaluating the 2 MB chunk
 * in one task, even if Route never opens; it loads the map when Route opens (behind LOADING MAP…). The
 * WebGL probe is not even made there.
 */
export function shouldPreloadMap(finePointer: boolean, webgl: () => boolean): boolean {
  return finePointer && webgl()
}

/** the longest wait (ms) for an idle moment before the map mounts anyway */
export const IDLE_TIMEOUT_MS = 600

/** Runs `fn` when the browser is idle (at most `timeout` ms from now); returns the cancel. */
export function whenIdle(fn: () => void, timeout = IDLE_TIMEOUT_MS): () => void {
  const w = globalThis as { requestIdleCallback?: (cb: () => void, o: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void }
  if (typeof w.requestIdleCallback === 'function') {
    const id = w.requestIdleCallback(fn, { timeout })
    return () => w.cancelIdleCallback?.(id)
  }
  const id = setTimeout(fn, 0)
  return () => clearTimeout(id)
}

/**
 * MapCanvas behind a dynamic import; screens use this so the main chunk never pays for three. The
 * scene mounts in the browser's next idle moment, so the screen around it paints and answers first.
 */
export function LazyMapCanvas(props: MapCanvasProps): React.JSX.Element {
  const [idle, setIdle] = useState(false)
  useEffect(() => whenIdle(() => setIdle(true)), [])
  if (!idle) return <MapLoading />
  return (
    <Suspense fallback={<MapLoading />}>
      <MapCanvas {...props} />
    </Suspense>
  )
}
