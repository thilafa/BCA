import type { ReactNode } from 'react'
import type { HoloEntry } from '@core/hold/holoCalibration'
import type { ShipHold } from '@core/hold/types'
import { codeOf } from '@core/model/commodityCodes'
import type { CameraDirection } from '@shared/camera'
import { CargoMark } from '../components/CargoMark'
import { LazyHoldCanvas } from '../components/hold/LazyHoldCanvas'
import { locationColorVar } from '../components/locationColors'
import { stepCanvas, type OverlayScene, type OverlayStep, type PieceBox } from './overlayModel'

export interface OverlayCardProps {
  scene: OverlayScene
  steps: OverlayStep[]
  /** the step selected */
  index: number
  /** where it is drawn (already kept on the display) */
  box: PieceBox
  editing: boolean
  opacity: number
  /** the run's cargo marks (commodityCodes): on the box tops and before each line's commodity */
  codes: ReadonlyMap<string, string>
  /** the ship's hold, the shared camera, the hologram and the pad chips (display-only); null with no ship */
  canvas: { hold: ShipHold; direction: CameraDirection | null; hologram: HoloEntry | null } | null
  /** ◀ ▶ (edit mode) */
  onStep(delta: 1 | -1): void
  /** the orbit ended (edit mode only; playing, the camera does not move) */
  onDirection?: (direction: CameraDirection) => void
  /** measures the card, for keeping it on the display */
  measure: (el: HTMLElement | null) => void
  /** the edit-mode grips (DRAG, S / M / L, the corner), null while playing */
  chrome: ReactNode
  /** one press past the last step: the FINISH check of the next stop, in place of the step's text (spec stop-advance §3.1) */
  finish?: { title: string; lines: string[]; footer: string } | null
}

/** A destination step's title takes its destination's colour; UNLOAD stays in the text colour. */
const titleColor = (step: OverlayStep): string | undefined => (step.kind === 'load' ? (step.destId === null ? 'var(--dest-unknown)' : locationColorVar(step.destId)) : undefined)

/**
 * The hold card (§5.5): the selected step's title with ◀ ▶ and `n / N` (both only with two steps or more), its lines
 * and footer, then the hold in 3D with that step lit. With no steps, only the hold.
 */
export function OverlayCard({ scene, steps, index, box, editing, opacity, codes, canvas, onStep, onDirection, measure, chrome, finish = null }: OverlayCardProps): React.JSX.Element {
  const step = steps[index]
  const many = steps.length > 1
  const drawn = stepCanvas(scene, steps, index)
  return (
    <section
      ref={measure}
      className={`overlay-piece overlay-card${editing ? ' editing' : ''}`}
      aria-label="HOLD"
      style={{ left: `${(box.x - box.width / 2) * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, opacity }}
    >
      {chrome}
      {finish && (
        <div className="overlay-card-text" role="dialog" aria-label="STOP DONE">
          <div className="overlay-card-head">
            <button type="button" className="overlay-step" aria-label="PREVIOUS STEP" onClick={() => onStep(-1)}>
              ◀
            </button>
            <h2 className="overlay-card-title">{finish.title}</h2>
          </div>
          {finish.lines.map((l) => (
            <p key={l} className="overlay-card-line mono">
              {l.endsWith(' (EST)') ? <>{l.slice(0, -' (EST)'.length)} <span className="amber">(EST)</span></> : l}
            </p>
          ))}
          <p className="label overlay-card-footer">{finish.footer}</p>
        </div>
      )}
      {!finish && step && (
        <div className="overlay-card-text">
          <div className="overlay-card-head">
            {many && (
              <button type="button" className="overlay-step" aria-label="PREVIOUS STEP" onClick={() => onStep(-1)}>
                ◀
              </button>
            )}
            <h2 className="overlay-card-title" style={{ color: titleColor(step) }}>
              {step.title}
            </h2>
            {many && (
              <span className="mono overlay-card-count">{`${index + 1} / ${steps.length}`}</span>
            )}
            {many && (
              <button type="button" className="overlay-step" aria-label="NEXT STEP" onClick={() => onStep(1)}>
                ▶
              </button>
            )}
          </div>
          {step.lines.map((l, i) => {
            const commodity = step.commodities[i] ?? ''
            return (
              <p key={l} className="overlay-card-line">
                <CargoMark mark={codeOf(codes, commodity)} commodity={commodity} />
                {l}
              </p>
            )
          })}
          <p className="label overlay-card-footer">{step.footer}</p>
        </div>
      )}
      <div className="overlay-canvas">
        {canvas ? (
          <LazyHoldCanvas
            hold={canvas.hold}
            placements={drawn.placements}
            offGrid={drawn.offGrid}
            boxes={scene.boxes}
            codes={codes}
            highlight={drawn.highlight}
            dimOthers
            bright={drawn.bright}
            view="iso"
            direction={canvas.direction}
            onDirection={onDirection}
            hologram={canvas.hologram}
          />
        ) : (
          <p className="label overlay-none">NO SHIP</p>
        )}
      </div>
    </section>
  )
}
