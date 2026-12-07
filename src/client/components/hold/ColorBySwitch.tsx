import { Tip } from '../../help/Tip'
import type { ColorBy } from './colorBy'

export interface ColorBySwitchProps {
  value: ColorBy
  onChange: (next: ColorBy) => void
}

const OPTIONS: { id: ColorBy; label: string }[] = [
  { id: 'location', label: 'LOCATION' },
  { id: 'cargo', label: 'CARGO' }
]

/** `COLOR BY` (its help tip) and a LOCATION | CARGO pair: what a box's colour means in the 3D hold, on this device */
export function ColorBySwitch({ value, onChange }: ColorBySwitchProps): React.JSX.Element {
  return (
    <div className="color-by">
      <Tip help="hold.colorBy">
        <span className="label color-by-label">COLOR BY</span>
      </Tip>
      <div className="segmented" role="group" aria-label="Color by">
        {OPTIONS.map((o) => (
          <button key={o.id} type="button" className={`touch-target ${value === o.id ? 'on' : ''}`} aria-pressed={value === o.id} onClick={() => onChange(o.id)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}
