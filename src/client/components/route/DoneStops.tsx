import { useState } from 'react'
import type { Location } from '@core/data/reference'
import type { StopRecord } from '@core/model/types'
import { doneStopText } from '../manifest/runsModel'

const SHOW_KEY = 'bca.routeShowDone'

/** whether this device shows the done stops (shown unless the owner hid them; localStorage can be unavailable) */
function storedShow(): boolean {
  try {
    return localStorage.getItem(SHOW_KEY) !== 'hidden'
  } catch {
    return true
  }
}

export interface DoneStopsProps {
  /** the run's completed stops, in completion order */
  stops: StopRecord[]
  locationById: ReadonlyMap<string, Location>
}

/**
 * The run's completed stops above the remaining ones (Polish 4): compact, muted, struck-through rows in completion
 * order, `✓ 13:02 · RAT'S NEST — PICK 149 SCU`, under a HIDE DONE (n) / SHOW DONE (n) toggle remembered per device.
 */
export function DoneStops({ stops, locationById }: DoneStopsProps): React.JSX.Element | null {
  const [show, setShow] = useState(storedShow)
  if (stops.length === 0) return null
  const toggle = (): void => {
    const next = !show
    setShow(next)
    try {
      localStorage.setItem(SHOW_KEY, next ? 'shown' : 'hidden')
    } catch {
      // the choice then lasts until the screen closes
    }
  }
  return (
    <section className="done-stops" aria-label="DONE STOPS">
      <button type="button" className="done-toggle touch-target" aria-expanded={show} onClick={toggle}>
        {show ? 'HIDE' : 'SHOW'} DONE ({stops.length})
      </button>
      {show && (
        <ol className="done-list">
          {stops.map((s, i) => (
            <li key={`${i}-${s.at}`} className="done-row mono">
              <span className="done-text">{doneStopText(s, locationById)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
