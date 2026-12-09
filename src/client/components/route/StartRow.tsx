import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Location } from '@core/data/reference'
import { Tip } from '../../help/Tip'
import { LocationPicker } from '../manifest/LocationPicker'
import { logClock, startSource } from './routeModel'
import { useNow } from './useNow'

export interface StartRowProps {
  /** where the route starts (AppState.currentLocation); null: not set, and the route plans from its first pickup */
  current: string | null
  locations: Location[]
  /** sends location.setCurrent; resolves false when the server refused it (the caller shows why) */
  onChange: (id: string) => Promise<boolean>
  /** who set `current` and when (AppState.currentLocationSet): the game log (its log time) or the owner */
  set?: { origin: 'log' | 'user'; at: string } | null
  /** the picker is open; given, the caller owns it (the NEXT STOP header's SET opens it too) */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** controls after SET / CHANGE, grouped with it at the line's right end (the Route screen's UNDO) */
  actions?: ReactNode
}

/**
 * The stop list's first row: `START · <place> · CHANGE`, or `START · NOT SET` in amber with SET. Either opens the
 * location search. A start the game log set says `FROM GAME LOG · 12 MIN AGO`, refreshed each minute, and past
 * 30 minutes reads CHECK START in amber; one set by hand says SET BY YOU. A manual change wins until the next log
 * location event (Polish 2 §2, Polish 3).
 */
export function StartRow({ current, locations, onChange, set = null, open: openProp, onOpenChange, actions }: StartRowProps): React.JSX.Element {
  const [ownOpen, setOwnOpen] = useState(false)
  const open = openProp ?? ownOpen
  const setOpen = (next: boolean): void => {
    if (onOpenChange) onOpenChange(next)
    if (openProp === undefined) setOwnOpen(next)
  }
  const now = useNow()
  const section = useRef<HTMLElement>(null)
  // opened from elsewhere (the header): the row comes into view
  useEffect(() => {
    if (open) section.current?.scrollIntoView?.({ block: 'nearest' })
  }, [open])
  const place = current !== null ? (locations.find((l) => l.id === current)?.name ?? current) : null
  const source = place !== null ? startSource(set, now) : null
  const pick = async (id: string): Promise<void> => {
    if (await onChange(id)) setOpen(false)
  }
  // the whole line, for the place's title when the line ellipsizes (not the line's own: START in it has a help tip)
  const sourceText =
    source?.origin === 'user'
      ? ' · SET BY YOU'
      : source?.origin === 'log' && set
        ? ` · FROM GAME LOG${source.age !== null ? ` · ${source.age}${source.stale ? ' · CHECK START' : ''}` : ''}`
        : ''
  const lineText = `START · ${place ?? 'NOT SET'}${sourceText}`
  return (
    <section className="start-row" aria-label="START" ref={section}>
      <div className="start-row-line">
        <span className="label">
          <Tip help="route.start">
            <span>START</span>
          </Tip>{' '}
          ·{' '}
          {place !== null ? (
            <span className="start-place" title={lineText}>
              {place}
            </span>
          ) : (
            <span className="amber" title={lineText}>
              NOT SET
            </span>
          )}
          {source?.origin === 'user' && <span className="start-source"> · SET BY YOU</span>}
          {source?.origin === 'log' && set && (
            <span className="start-source" title={`GAME LOG · ${logClock(set.at)}`}>
              {' · FROM GAME LOG'}
              {source.age !== null && (source.stale ? <span className="amber"> · {source.age} · CHECK START</span> : ` · ${source.age}`)}
            </span>
          )}
        </span>
        {/* one group flush right: SET / CHANGE and what follows it, 8 px apart; the label gives way first */}
        <div className="start-row-actions">
          <button type="button" className="touch-target" aria-expanded={open} onClick={() => setOpen(!open)}>
            {place !== null ? 'CHANGE' : 'SET'}
          </button>
          {actions}
        </div>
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
