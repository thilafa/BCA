/**
 * The map area before the scene draws: the chunk loading, the idle wait, the shaders compiling.
 * `over` lies over a canvas that is already there.
 */
export function MapLoading({ over = false }: { over?: boolean }): React.JSX.Element {
  return (
    <div className={over ? 'map-loading map-loading-over' : 'map-canvas map-loading'} role="status">
      LOADING MAP…
    </div>
  )
}
