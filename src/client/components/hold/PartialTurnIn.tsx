import { Stepper } from '../Stepper'
import { HoldDrawer } from './HoldDrawer'
import type { StopChecks } from './holdModel'
import { achievableScu, boxesForScu, scuOf, type BoxInfo } from './stopView'

export interface PartialTurnInProps {
  /** this stop's unload boxes in pull order and load boxes in list order */
  unload: BoxInfo[]
  load: BoxInfo[]
  checks: StopChecks
  onChange: (checks: StopChecks) => void
  onClose: () => void
}

/** an objective's boxes at this stop: checked SCU, the stepper bounds and the re-check */
function ScuStepper({ title, label, boxes, checked, onPick }: { title: string; label: string; boxes: BoxInfo[]; checked: string[]; onPick: (ids: string[]) => void }): React.JSX.Element {
  const on = new Set(checked)
  // only amounts whole boxes add up to (8 + 32: 0, 8, 32, 40)
  const values = achievableScu(boxes)
  return (
    <div className="fix-row">
      <span className="label">{title}</span>
      <Stepper
        label={label}
        value={scuOf(boxes.filter((b) => on.has(b.id)))}
        min={0}
        max={scuOf(boxes)}
        step={Math.min(...boxes.map((b) => b.size))}
        values={values}
        onCommit={(scu) => onPick(boxesForScu(boxes, scu))}
      />
    </div>
  )
}

/**
 * Per objective, how much SCU was really delivered and picked up here. It only re-ticks the
 * checklists (whole boxes, in order), so STOP COMPLETE stays the one action that sends anything.
 */
export function PartialTurnIn({ unload, load, checks, onChange, onClose }: PartialTurnInProps): React.JSX.Element {
  const objectives = [...new Set([...unload, ...load].map((b) => b.objectiveId))]
  const replace = (list: string[], boxes: BoxInfo[], ids: string[]): string[] => {
    const mine = new Set(boxes.map((b) => b.id))
    return [...list.filter((id) => !mine.has(id)), ...ids]
  }
  return (
    <HoldDrawer title="PARTIAL TURN-IN" label="Partial turn-in" onClose={onClose}>
      {objectives.map((o) => {
        const drops = unload.filter((b) => b.objectiveId === o)
        const picks = load.filter((b) => b.objectiveId === o)
        const first = drops[0] ?? picks[0]!
        const name = `${first.commodity} ${first.contract}`
        return (
          <fieldset key={o} className="fix-objective">
            <legend className="label">
              {first.commodity} · {first.contract}
            </legend>
            {drops.length > 0 && (
              <ScuStepper title="DELIVERED" label={`Delivered SCU ${name}`} boxes={drops} checked={checks.unload} onPick={(ids) => onChange({ ...checks, unload: replace(checks.unload, drops, ids) })} />
            )}
            {picks.length > 0 && (
              <ScuStepper title="PICKED UP" label={`Picked SCU ${name}`} boxes={picks} checked={checks.load} onPick={(ids) => onChange({ ...checks, load: replace(checks.load, picks, ids) })} />
            )}
          </fieldset>
        )
      })}
    </HoldDrawer>
  )
}
