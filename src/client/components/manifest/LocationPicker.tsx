import { useState } from 'react'
import type { Location } from '@core/data/reference'
import { LOCATION_LIST_LIMIT, filterLocations, suggestLocations } from './manifestModel'

export interface LocationPickerProps {
  /** "Destination" or "Pickup": names the controls */
  label: string
  value: string | null
  /** the text the log or reader produced, shown when it differs from the matched value */
  raw: string | null
  locations: Location[]
  onChange: (id: string) => void
  /** the reader was unsure of this value: outlined amber until it is changed */
  uncertain?: boolean
}

const describe = (l: Location): string => `${l.name}${l.system ? ` · ${l.system}` : ''}`

/** Searchable location list with the raw log text and up to 3 closest suggestions. */
export function LocationPicker({ label, value, raw, locations, onChange, uncertain = false }: LocationPickerProps): React.JSX.Element {
  const [query, setQuery] = useState('')
  const selected = locations.find((l) => l.id === value) ?? null
  const suggestions = raw ? suggestLocations(raw, locations).filter((l) => l.id !== value) : []

  return (
    <div className="picker">
      {raw !== null && (
        <div className="picker-raw label">
          LOG READ: <span className={`mono ${selected ? '' : 'amber'}`}>{`'${raw}'`}</span>
        </div>
      )}
      <div className={`picker-value ${selected && !uncertain ? 'matched' : 'amber'}`}>
        {selected ? (
          <>
            <span>{describe(selected)}</span>
            <span className={`elevator-badge ${selected.hasElevator ? 'has' : 'none'}`}>
              {selected.hasElevator ? 'EXT ELEV' : 'NO EXT ELEV'}
            </span>
          </>
        ) : (
          <span>{raw ? 'NOT MATCHED' : 'NONE SELECTED'}</span>
        )}
      </div>
      {suggestions.length > 0 && (
        <div className="picker-suggestions">
          {suggestions.map((l) => (
            <button key={l.id} type="button" className="touch-target" aria-label={`Suggest: ${l.name}`} onClick={() => onChange(l.id)}>
              {l.name}
            </button>
          ))}
        </div>
      )}
      <input
        className="field-input"
        type="search"
        placeholder="Search name or id"
        aria-label={`Search ${label.toLowerCase()}`}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {query.trim() === '' && <p className="label">TYPE TO SEARCH · SHOWING FIRST {LOCATION_LIST_LIMIT}</p>}
      <ul className="picker-list">
        {filterLocations(query, locations).map((l) => (
          <li key={l.id}>
            <button
              type="button"
              className="touch-target"
              aria-label={`${label}: ${l.name}`}
              aria-pressed={l.id === value}
              onClick={() => onChange(l.id)}
            >
              <span>{l.name}</span>
              <span className="label">{l.system ?? ''}</span>
              <span className={`elevator-badge ${l.hasElevator ? 'has' : 'none'}`}>{l.hasElevator ? 'EXT ELEV' : 'NO EXT ELEV'}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
