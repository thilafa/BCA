import { lazy, Suspense } from 'react'
import type { HoldCanvasProps } from './HoldCanvas'

// three is large: load it only when a screen actually shows the hold
const HoldCanvas = lazy(() => import('./HoldCanvas'))

/** HoldCanvas behind a dynamic import; screens use this so Manifest and Route never pay for three. */
export function LazyHoldCanvas(props: HoldCanvasProps): React.JSX.Element {
  return (
    <Suspense fallback={<div className="hold-canvas hold-loading">LOADING HOLD</div>}>
      <HoldCanvas {...props} />
    </Suspense>
  )
}
