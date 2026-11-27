import { useState } from 'react'
import type { Location } from '@core/data/reference'
import { LocationPicker } from '../manifest/LocationPicker'

export interface StartRowProps {
  /** where the route starts (AppState.currentLocation); null: not set, and the route plans from its first pickup */
  current: string | null
  locations: Location[]
  /** sends location.setCurrent; resolves false when the server refused it (the caller shows why) */
  onChange: (id: string) => Promise<boolean>
}

/**
 * The stop list's first row: `START · <place> · CHANGE`, or `START · NOT SET` in amber with SET. Either opens the
 * location search. Manual only: the game log gives no player location today.
 */
export function StartRow({ current, locations, onChange }: StartRowProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const place = current !== null ? (locations.find((l) => l.id === current)?.name ?? current) : null
  const pick = async (id: string): Promise<void> => {
    if (await onChange(id)) setOpen(false)
  }
  return (
    <section className="start-row" aria-label="START">
      <div className="start-row-line">
        <span className="label">
          START · {place !== null ? <span className="start-place">{place}</span> : <span className="amber">NOT SET</span>}
        </span>
        <button type="button" className="touch-target" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {place !== null ? 'CHANGE' : 'SET'}
        </button>
      </div>
      {open && (
        <div className="start-row-picker">
          <LocationPicker label="Start point" value={current} raw={null} locations={locations} onChange={(id) => void pick(id)} />
          <button type="button" className="touch-target" onClick={() => setOpen(false)}>
            CANCEL
          </button>
        </div>
      )}
    </section>
  )
}
