import { Fragment } from 'react'
import type { SystemId } from '@core/data/reference'
import { KindIcon } from './KindIcon'
import { KIND_LABEL, type MapKind } from './mapKinds'
import type { MapView } from './mapModel'

const SYSTEMS: SystemId[] = ['stanton', 'pyro', 'nyx']
export const MAP_LEGEND = 'LEFT DRAG PAN · RIGHT DRAG ROTATE · WHEEL ZOOM · DOUBLE-CLICK FOCUS'
/** the kinds the map key shows (a surface stop is its numbered badge) */
const KEY_KINDS: MapKind[] = ['planet', 'moon', 'station', 'gateway']

export interface MapControlsBarProps {
  view: MapView
  /** the focused body's name (focus view) */
  bodyName: string | null
  onView: (view: MapView) => void
  onFitRoute: () => void
  onResetView: () => void
}

/** The 3D route map's controls: system tabs and ALL, the focus breadcrumb with BACK TO SYSTEM, FIT ROUTE, RESET VIEW, the kind key and the legend. */
export function MapControlsBar({ view, bodyName, onView, onFitRoute, onResetView }: MapControlsBarProps): React.JSX.Element {
  return (
    <div className="map-controls">
      <div className="map-controls-top">
        {view.mode === 'focus' && (
          <nav className="map-crumb" aria-label="Map focus">
            <span className="map-crumb-path">
              {view.system.toUpperCase()} › {(bodyName ?? view.bodyId).toUpperCase()}
            </span>
            <button type="button" className="touch-target" onClick={() => onView({ mode: 'system', system: view.system })}>
              ◂ BACK TO SYSTEM
            </button>
          </nav>
        )}
        <div className="map-tabs segmented" role="group" aria-label="Map system">
          {SYSTEMS.map((s) => (
            <button key={s} type="button" className="touch-target" aria-pressed={view.mode !== 'all' && view.system === s} onClick={() => onView({ mode: 'system', system: s })}>
              {s.toUpperCase()}
            </button>
          ))}
          <button type="button" className="touch-target" aria-pressed={view.mode === 'all'} onClick={() => onView({ mode: 'all' })}>
            ALL
          </button>
        </div>
      </div>
      <div className="map-controls-bottom">
        <button type="button" className="map-fit touch-target" onClick={onFitRoute}>
          FIT ROUTE
        </button>
        <button type="button" className="touch-target" onClick={onResetView}>
          RESET VIEW
        </button>
        <ul className="map-kinds" aria-label="Map key">
          {KEY_KINDS.map((k) => (
            <li key={k}>
              <KindIcon kind={k} size={14} />
              {KIND_LABEL[k]}
            </li>
          ))}
        </ul>
        {/* each hint on one line: a narrow map wraps the legend between hints, never inside one */}
        <span className="map-legend">
          {MAP_LEGEND.split(' · ').map((hint, i) => (
            <Fragment key={hint}>
              {i > 0 && ' · '}
              <span className="map-legend-hint">{hint}</span>
            </Fragment>
          ))}
        </span>
      </div>
    </div>
  )
}
