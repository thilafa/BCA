import { useState } from 'react'
import { codeOf } from '@core/model/commodityCodes'
import { CargoMark } from '../CargoMark'
import { stepCanvas, type OverlayScene, type OverlayStep } from '../../overlay/overlayModel'
import { Tip } from '../../help/Tip'
import type { HoldCanvasProps } from './HoldCanvas'
import { LazyHoldCanvas } from './LazyHoldCanvas'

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
  canvas: Pick<HoldCanvasProps, 'hold' | 'view' | 'direction' | 'onDirection' | 'hologram' | 'pads'> | null
}

/**
 * A stop the game confirmed on its own, kept on the Hold screen until it is released (§5.7): the banner with NEXT STOP,
 * the stop's steps (UNLOAD, then one per destination) and the hold for the step selected. Display-only: nothing to
 * tick, no box to move, no STOP COMPLETE.
 */
export function HeldStopView({ scene, steps, placeName, onRelease, codes, canvas }: HeldStopViewProps): React.JSX.Element {
  const [picked, setPicked] = useState(0)
  // the steps can shrink under the selection (work confirmed elsewhere): the last one stays selected
  const selected = Math.min(picked, Math.max(0, steps.length - 1))
  const drawn = stepCanvas(scene, steps, selected)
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
          <div className="hold-viewport">
            {canvas ? (
              <LazyHoldCanvas
                {...canvas}
                placements={drawn.placements}
                offGrid={drawn.offGrid}
                boxes={scene.boxes}
                codes={codes}
                highlight={drawn.highlight}
                dimOthers
                bright={drawn.bright}
              />
            ) : (
              <p className="label hold-none">NO SHIP · CHECKLISTS ONLY</p>
            )}
          </div>
        </div>
        <section className="hold-side" aria-label="HELD STOP">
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
