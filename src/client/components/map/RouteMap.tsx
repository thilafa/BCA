import { useMemo, useRef, useState, type RefObject } from 'react'
import type { Body } from '@core/data/bodies'
import type { Location } from '@core/data/reference'
import type { AppState } from '@core/model/types'
import type { PlanView } from '@core/plan/buildPlan'
import type { QtEstimate } from '@core/plan/qt'
import { defaultSystem } from '../route/routeModel'
import { BodySection } from './BodySection'
import { LazyMapCanvas } from './LazyMapCanvas'
import { LocationTooltip } from './LocationTooltip'
import type { MapCommands } from './MapCanvas'
import { doneCardText, doneRowsAt, type DoneText } from './mapCards'
import { MapControlsBar } from './MapControlsBar'
import { buildMapModel, stopCard, type MapMarker, type MapModel, type MapView } from './mapModel'
import { viewForStop } from './mapSync'
import { WaypointCard } from './WaypointCard'

const NO_MODEL: MapModel = { markers: [], bodies: [], routeSegments: [], exits: [], unplaced: [], bounds: { min: [0, 0, 0], max: [0, 0, 0] } }

/** The Route screen's map state, shared by the map and the stop list. */
export interface RouteMapSync {
  view: MapView
  setView: (view: MapView) => void
  /** 1-based plan position of the selected stop (its card is open), or null */
  selectedStop: number | null
  model: MapModel
  /** the canvas's view commands (FIT ROUTE, RESET VIEW, frame a stop) */
  commands: RefObject<MapCommands | null>
  /** picked in the list: shown in a view that draws it, selected and framed */
  selectFromList: (stop: number) => void
  /** picked on the map: selected (the list scrolls to it) */
  selectFromMap: (stop: number) => void
  clearSelection: () => void
  /** the open done stop (its run.stops index, past stops P10): its check on the map is ringed */
  openDone: number | null
  /** OPEN on a done stop's row on the map: the Route list opens that stop and scrolls to it */
  openDoneFromMap: (index: number) => void
}

/** the Route screen's open done stop (per device screen state), as the map reads and opens it */
export interface RouteMapDone {
  open: number | null
  onOpen: (index: number) => void
}

const NO_DONE: RouteMapDone = { open: null, onOpen: () => {} }

/**
 * The map view and the selected stop for the Route screen. The view opens on the next stop's system;
 * a selection belongs to its stop, so it ends when the plan moves another stop into that position.
 * Without the map (`enabled` false: no WebGL) no model is built.
 */
export function useRouteMap(plan: PlanView | null, state: AppState | null, locations: Location[], bodies: Body[], enabled = true, done: RouteMapDone = NO_DONE): RouteMapSync {
  const [picked, setView] = useState<MapView | null>(null)
  const [selected, setSelected] = useState<{ n: number; locationId: string } | null>(null)
  const commands = useRef<MapCommands | null>(null)
  const opening = defaultSystem(plan, locations, state?.currentLocation ?? null)
  const view = useMemo<MapView>(() => picked ?? { mode: 'system', system: opening }, [picked, opening])
  const colors = state?.locationColors
  const elevators = state?.elevatorOverrides
  const start = state?.currentLocation ?? null
  // Polish 4: the run's done stops, for the flown trail and the checks
  const stops = state?.run?.stops
  const flown = useMemo(() => (stops ?? []).map((s) => s.place), [stops])
  const model = useMemo(
    () => (plan && enabled ? buildMapModel(plan, locations, bodies, view, colors, elevators, start, flown) : NO_MODEL),
    [plan, locations, bodies, view, colors, elevators, start, flown, enabled]
  )
  const selectedStop = selected && plan?.stops[selected.n - 1]?.locationId === selected.locationId ? selected.n : null
  const select = (n: number): void => {
    const stop = plan?.stops[n - 1]
    setSelected(stop ? { n, locationId: stop.locationId } : null)
  }
  return {
    view,
    setView,
    selectedStop,
    model,
    commands,
    selectFromList: (n) => {
      if (!plan) return
      const next = viewForStop(view, model, n, plan, locations)
      if (next !== view) setView(next)
      select(n)
      if (!model.unplaced.includes(n)) commands.current?.frameStop(n)
    },
    selectFromMap: select,
    clearSelection: () => setSelected(null),
    openDone: done.open,
    openDoneFromMap: done.onOpen
  }
}

export interface RouteMapProps {
  sync: RouteMapSync
  plan: PlanView
  state: AppState
  locations: Location[]
  bodies: Body[]
  onOpenContract: (contractId: string) => void
  /** the stop where SCU HERE? can be asked (the next stop), and what it opens (the Hold screen's card) */
  scuHereStop: number | null
  onScuHere: () => void
  /** the browser took the WebGL context away: the screen shows the 2D chart */
  onContextLost: () => void
  /** each stop's estimated quantum travel time, by index (Polish 3) */
  qt?: (QtEstimate | null)[]
}

/** The Route screen's 3D map: controls bar, the lazy canvas, the selected stop's card and the place tooltips. */
export function RouteMap({ sync, plan, state, locations, bodies, onOpenContract, scuHereStop, onScuHere, onContextLost, qt = [] }: RouteMapProps): React.JSX.Element {
  const { view, model, selectedStop } = sync
  const locationById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])
  // past stops P10: each done stop's row in the place cards, `✓ 13:21 · DROP 32 SCU`
  const runStops = state.run?.stops
  const doneText = useMemo<DoneText>(() => (i) => {
    const s = runStops?.[i]
    return s ? doneCardText(s) : ''
  }, [runStops])
  const doneRows = (locationId: string) => doneRowsAt(model, locationId, doneText)

  // FOCUS (a double click or tap, a FOCUS row): one fluid map, no separate view; the body's system view (picked
  // first when another view shows) flies to the body, framed with its moons and places
  const focusOn = (id: string): void => {
    const body = bodies.find((b) => b.id === id)
    if (!body) return
    if (view.mode !== 'system' || view.system !== body.system) sync.setView({ mode: 'system', system: body.system })
    sync.commands.current?.frameBody(id)
  }
  // MC-R15: a station's tooltip and a stop's card lead to the body the place belongs to
  // `openDone`: OPEN on a done stop's row there (the card or tooltip it sits in closes). `ownPlace`: the card's or
  // tooltip's own place, whose done rows it lists already: not again under the body's surface places
  const bodySection = (id: string | null | undefined, openDone: (index: number) => void, ownPlace: string): React.ReactNode => {
    const body = id ? model.bodies.find((b) => b.id === id) : undefined
    return body ? (
      <BodySection
        body={body}
        onFocus={() => focusOn(body.id)}
        onZoomTo={(locationId) => sync.commands.current?.zoomToPlace(locationId)}
        onSelectStop={sync.selectFromMap}
        doneRows={(locationId) => (locationId === ownPlace ? [] : doneRows(locationId))}
        onOpenDone={openDone}
      />
    ) : null
  }
  /** OPEN in the selected stop's card: the card closes, the Route list opens the done stop */
  const openDoneFromCard = (index: number): void => {
    sync.clearSelection()
    sync.openDoneFromMap(index)
  }

  const stop = selectedStop === null ? undefined : plan.stops[selectedStop - 1]
  const card =
    selectedStop !== null && stop ? (
      <WaypointCard
        // another stop (even on the same marker) starts with its chooser closed
        key={selectedStop}
        card={stopCard(plan, selectedStop - 1, state, locations)}
        contracts={[...new Set([...stop.picks, ...stop.drops].map((l) => l.contractId))].map((id) => ({ id, title: state.contracts[id]?.title ?? id }))}
        onOpenContract={onOpenContract}
        onScuHere={selectedStop === scuHereStop ? onScuHere : undefined}
        onClose={sync.clearSelection}
        qt={qt[selectedStop - 1] ?? null}
        done={doneRows(stop.locationId)}
        onOpenDone={openDoneFromCard}
        body={bodySection(model.markers.find((m) => m.stopNumbers.includes(selectedStop))?.body, openDoneFromCard, stop.locationId)}
      />
    ) : null

  // `openDone` closes the tooltip and opens the done stop in the Route list
  const placeTooltip = (m: MapMarker, openDone: (index: number) => void): React.ReactNode => {
    const loc = locationById.get(m.locationId)
    if (!loc) return null
    return (
      <LocationTooltip
        name={loc.name}
        hasElevator={state.elevatorOverrides[loc.id] ?? loc.hasElevator}
        approx={m.approx}
        done={doneRows(loc.id)}
        onOpenDone={openDone}
      >
        {bodySection(m.body, openDone, loc.id)}
      </LocationTooltip>
    )
  }

  return (
    <div className="route-map">
      <LazyMapCanvas
        ref={sync.commands}
        model={model}
        view={view}
        selectedStop={selectedStop}
        onSelectStop={sync.selectFromMap}
        onFocus={focusOn}
        onOpenSystem={(system) => sync.setView({ mode: 'system', system })}
        onContextLost={onContextLost}
        card={card}
        placeTooltip={placeTooltip}
        openDone={sync.openDone}
        doneText={doneText}
        onOpenDone={sync.openDoneFromMap}
      />
      <MapControlsBar
        view={view}
        onView={sync.setView}
        onFitRoute={() => sync.commands.current?.fitRoute()}
        onResetView={() => sync.commands.current?.resetView()}
      />
    </div>
  )
}
