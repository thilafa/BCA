import { lazy, Suspense } from 'react'
import type { MapCanvasProps } from './MapCanvas'

// three is large: load it only when the route screen actually shows the map
const MapCanvas = lazy(() => import('./MapCanvas'))

/** MapCanvas behind a dynamic import; screens use this so the main chunk never pays for three. */
export function LazyMapCanvas(props: MapCanvasProps): React.JSX.Element {
  return (
    <Suspense fallback={<div className="map-canvas map-loading">LOADING MAP</div>}>
      <MapCanvas {...props} />
    </Suspense>
  )
}
