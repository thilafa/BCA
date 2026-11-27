import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/barlow-condensed/500.css'
import '@fontsource/barlow-condensed/600.css'
import '@fontsource/barlow-condensed/700.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/700.css'
import './theme.css'
import { App } from './App'
import { preloadMapCanvas, whenIdle } from './components/map/LazyMapCanvas'
import { hasWebGL } from './components/map/webgl'

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>
)

// the 3D map's chunk loads in idle time after start, so the Route screen opens warm (not without WebGL:
// that screen draws the 2D chart); a failure here is retried when the map mounts
whenIdle(() => {
  if (hasWebGL()) preloadMapCanvas().catch(() => {})
}, 3000)
