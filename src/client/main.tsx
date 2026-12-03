import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/barlow-condensed/500.css'
import '@fontsource/barlow-condensed/600.css'
import '@fontsource/barlow-condensed/700.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/700.css'
import './theme.css'
import { App } from './App'
import { BcaProvider } from './BcaProvider'
import { preloadMapCanvas, shouldPreloadMap, whenIdle } from './components/map/LazyMapCanvas'
import { hasWebGL } from './components/map/webgl'
import { OverlayApp } from './overlay/OverlayApp'

// BCA's overlay window loads /overlay: the overlay page alone, no app shell
const overlay = location.pathname === '/overlay'

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    {overlay ? (
      <BcaProvider>
        <OverlayApp />
      </BcaProvider>
    ) : (
      <App />
    )}
  </StrictMode>
)

// the 3D map's chunk loads in idle time after start, so the Route screen opens warm: on the PC (a fine
// pointer) with WebGL, not on a touch-only tablet (see shouldPreloadMap); a failure here is retried when
// the map mounts. The overlay never shows the map
if (!overlay) whenIdle(() => {
  const fine = typeof matchMedia === 'function' ? matchMedia('(any-pointer: fine)').matches : true
  if (shouldPreloadMap(fine, hasWebGL)) preloadMapCanvas().catch(() => {})
}, 3000)
