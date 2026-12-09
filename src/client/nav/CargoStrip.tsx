import { useMemo, type ReactNode } from 'react'
import { useBca } from '../BcaProvider'
import { pickDropText, stopName } from '../components/route/routeModel'
import { MODULES, viewLabel, type ViewId } from './nav'
import { ViewStrip } from './ViewStrip'

export interface CargoStripProps {
  /** the BCA key, drawn first */
  navKey?: ReactNode
  /** the CARGO view on screen */
  view: ViewId
  /** MANIFEST / ROUTE / HOLD: goes to that view */
  onGo: (view: ViewId) => void
  /** + CONTRACT: opens the chooser (CAPTURE SCREEN / ENTER BY HAND, spec §7a) */
  onAddContract: () => void
}

const CARGO_VIEWS = MODULES.find((m) => m.id === 'cargo')!.views

/**
 * The CARGO views' top strip (approved mockup docs/design/navigation/CornerCargo.dc.html, spec §6): the key,
 * `CARGO › VIEW`, the next stop with its pick/drop summary as the Route header shows them, MANIFEST / ROUTE / HOLD,
 * and + CONTRACT at the right end. It only sums up: each screen keeps its own header.
 */
export function CargoStrip({ navKey, view, onGo, onAddContract }: CargoStripProps): React.JSX.Element {
  const { plan, locations } = useBca()
  const locationById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])
  const next = plan?.nextStop ?? null
  const moves = next ? pickDropText(next) : null
  return (
    <ViewStrip navKey={navKey} label={viewLabel(view, null)} stripClassName="cargo-nav">
      <span className="cargo-nav-next">NEXT STOP</span>
      {next && moves && (
        <>
          <strong className="cargo-nav-name">{stopName(next, locationById)}</strong>
          <span className="cargo-nav-moves">
            {moves.pick} · {moves.drop}
          </span>
        </>
      )}
      {/* the strip's own navigation (a landmark): the same flex box the switcher always was */}
      <nav className="cargo-nav-views" aria-label="Cargo views">
        {CARGO_VIEWS.map((v) => (
          <button key={v.id} type="button" aria-pressed={view === v.id} onClick={() => onGo(v.id)}>
            {v.label}
          </button>
        ))}
      </nav>
      <button type="button" className="primary cargo-nav-add" onClick={onAddContract}>
        + CONTRACT
      </button>
    </ViewStrip>
  )
}
