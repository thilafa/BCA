import { useState } from 'react'
import type { Location } from '@core/data/reference'
import { codeOf, commodityKey } from '@core/model/commodityCodes'
import { CargoMark } from '../CargoMark'
import { stepCanvas, type OverlayScene, type OverlayStep } from '../../overlay/overlayModel'
import { Tip } from '../../help/Tip'
import type { HoldCanvasProps } from './HoldCanvas'
import { LazyHoldCanvas } from './LazyHoldCanvas'
import { CargoChips } from './CargoChips'
import type { ColorBy } from './colorBy'
import { DestinationChips } from './DestinationChips'
import { useHoldFocus, type Focus } from './holdFocus'
import { holdCargo, holdLegend } from './stopView'

export interface HeldStopViewProps {
  scene: OverlayScene
  steps: OverlayStep[]
  /** the held stop's display name */
  placeName: string
  /** NEXT STOP: releases the held stop */
  onRelease: () => void
  /** the run's cargo marks (commodityCodes): on the box tops and before each step line's commodity */
  codes: ReadonlyMap<string, string>
  /** the hold, the shared camera and the pad chips (display-only); null with no ship (the steps only) */
  canvas: Pick<HoldCanvasProps, 'hold' | 'view' | 'direction' | 'onDirection' | 'hologram'> | null
  /** what a box's colour means: the Hold screen's choice, one setting for both views (LCC-R19) */
  colorBy: ColorBy
  onColorBy: (next: ColorBy) => void
  /** the run's commodity colours (commodityColors) */
  cargoColors: ReadonlyMap<string, number>
  /** for the destination chips: places by id and the drop-off letters (holdLetters) */
  locationById: Map<string, Location>
  letters: ReadonlyMap<string, string>
  /** the Hold screen's side tools row (UNDO, MORE ▾), heading the side column */
  sideTools?: React.ReactNode
}

/**
 * A stop the game confirmed on its own, kept on the Hold screen until it is released (§5.7): the banner with NEXT STOP,
 * the stop's steps (UNLOAD, then one per destination) and the hold for the step selected. Display-only: nothing to
 * tick, no box to move, no STOP COMPLETE.
 */
export function HeldStopView({ scene, steps, placeName, onRelease, codes, canvas, colorBy, onColorBy, cargoColors, locationById, letters, sideTools }: HeldStopViewProps): React.JSX.Element {
  const [picked, setPicked] = useState(0)
  // the steps can shrink under the selection (work confirmed elsewhere): the last one stays selected
  const selected = Math.min(picked, Math.max(0, steps.length - 1))
  const drawn = stepCanvas(scene, steps, selected)
  // the held view's own hover and pin: a pin made on the normal view never lights this one
  const focus = useHoldFocus()
  const shown = [...drawn.placements, ...drawn.offGrid]
  const shownIds = new Set(shown.map((p) => p.boxId))
  const destOf = new Map(scene.boxes.map((b) => [b.id, b.destId]))
  const cargoOf = new Map(scene.boxes.map((b) => [b.id, commodityKey(b.commodity)]))
  const boxesOf = (f: Focus | null): string[] => {
    if (f?.kind === 'dest') return shown.filter((p) => (destOf.get(p.boxId) ?? null) === f.destId).map((p) => p.boxId)
    if (f?.kind === 'cargo') return shown.filter((p) => (cargoOf.get(p.boxId) ?? '') === f.commodity).map((p) => p.boxId)
    return []
  }
  const pinnedBoxes = boxesOf(focus.pin)
  const fadeOthers = pinnedBoxes.some((id) => shownIds.has(id))
  // unpinned: the selected step's boxes (hover included); pinned: the pin's boxes only
  const bright = focus.pin ? [...new Set([...pinnedBoxes, ...boxesOf(focus.hover)])] : [...new Set([...drawn.bright, ...boxesOf(focus.hover)])]
  // a tapped box isolates its colour group (display-only: it never selects a box for a move); an empty spot unpins
  const pickBox = (boxId: string | null): void =>
    boxId === null
      ? focus.setPin(null)
      : focus.togglePin(colorBy === 'cargo' ? { kind: 'cargo', commodity: cargoOf.get(boxId) ?? '' } : { kind: 'dest', destId: destOf.get(boxId) ?? null })
  const changeColorBy = (next: ColorBy): void => {
    if (next !== colorBy) focus.setPin(null)
    onColorBy(next)
  }
  return (
    <>
      <div className="banner held-banner" role="status">
        <span>HOLDING {placeName.toUpperCase()} · CONFIRMED FROM THE GAME</span>
        <Tip help="hold.held" button>
          <button type="button" className="primary touch-target" onClick={onRelease}>
            NEXT STOP
          </button>
        </Tip>
      </div>
      <div className="hold-body">
        <div className="hold-stage panel">
          {canvas && (
            <CargoChips
              entries={holdCargo(shown, scene.boxes, codes)}
              pinned={focus.pin?.kind === 'cargo' ? focus.pin.commodity : undefined}
              onHover={(commodity, on, pointerType) => (on ? focus.hoverOn({ kind: 'cargo', commodity }, pointerType) : focus.hoverOff({ kind: 'cargo', commodity }))}
              onToggle={(commodity) => focus.togglePin({ kind: 'cargo', commodity })}
              colorBy={colorBy}
              colors={cargoColors}
              onColorBy={changeColorBy}
            />
          )}
          <div className="hold-viewport">
            {canvas ? (
              <>
                <LazyHoldCanvas
                  {...canvas}
                  placements={drawn.placements}
                  offGrid={drawn.offGrid}
                  boxes={scene.boxes}
                  codes={codes}
                  highlight={drawn.highlight}
                  dimOthers
                  bright={bright}
                  fadeOthers={fadeOthers}
                  colorBy={colorBy}
                  cargoColors={cargoColors}
                  onPickBox={pickBox}
                  onDragging={focus.setDragging}
                />
                {colorBy === 'location' && (
                  <DestinationChips
                    entries={holdLegend(shown, scene.boxes, locationById, letters)}
                    pinned={focus.pin?.kind === 'dest' ? focus.pin.destId : undefined}
                    onHover={(destId, on, pointerType) => (on ? focus.hoverOn({ kind: 'dest', destId }, pointerType) : focus.hoverOff({ kind: 'dest', destId }))}
                    onToggle={(destId) => focus.togglePin({ kind: 'dest', destId })}
                  />
                )}
              </>
            ) : (
              <p className="label hold-none">NO SHIP · CHECKLISTS ONLY</p>
            )}
          </div>
        </div>
        <section className="hold-side" aria-label="HELD STOP">
          {sideTools}
          {steps.length === 0 ? (
            <p className="label panel held-none">NOTHING TO MOVE HERE</p>
          ) : (
            <ol className="held-steps">
              {steps.map((s, i) => (
                <li key={s.key}>
                  <button type="button" className={`panel held-step ${i === selected ? 'on' : ''}`} aria-pressed={i === selected} onClick={() => setPicked(i)}>
                    <strong className="held-step-title">{s.title}</strong>
                    {s.lines.map((l, i) => {
                      const commodity = s.commodities[i] ?? ''
                      return (
                        <span key={l} className="held-step-line">
                          <CargoMark mark={codeOf(codes, commodity)} commodity={commodity} />
                          {l}
                        </span>
                      )
                    })}
                    <span className="label held-step-footer">{s.footer}</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </>
  )
}
