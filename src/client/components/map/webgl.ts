let known: boolean | null = null

/** The browser can draw the 3D map: it has WebGL and gives a context. Checked once. */
export function hasWebGL(): boolean {
  if (known !== null) return known
  try {
    // no WebGL at all (an old browser, or a test DOM): no canvas probe
    if (typeof WebGLRenderingContext === 'undefined') return (known = false)
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl')
    known = gl !== null
    // the probe's context is not kept (browsers cap the live ones)
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
  } catch {
    known = false
  }
  return known
}

/**
 * Calls `onLost` when the browser takes the canvas's WebGL context away (a GPU reset, too many live
 * contexts): the 3D scene is gone, so the screen falls back to the 2D chart. Returns the cleanup.
 */
export function onContextLost(canvas: HTMLCanvasElement, onLost: () => void): () => void {
  canvas.addEventListener('webglcontextlost', onLost)
  return () => canvas.removeEventListener('webglcontextlost', onLost)
}
