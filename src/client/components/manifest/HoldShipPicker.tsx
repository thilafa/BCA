import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Ship } from '@core/data/reference'
import { useBca } from '../../BcaProvider'
import { placePopover } from '../popoverPlacement'
import { selectOnFocusProps } from '../selectOnFocus'
import { ShipLine, filterShips } from '../ShipLine'
import { InlineError, useAction } from '../useAction'
import { useIncrementalList } from '../useIncrementalList'

/** The RECENT group: the server's recent ships, or the current ship alone while none are recorded. */
export function recentShipNames(recent: readonly string[] | undefined, shipName: string | null): string[] {
  if (recent && recent.length > 0) return [...recent]
  return shipName ? [shipName] : []
}

/**
 * The HOLD LOAD title row's ship button (name ▾) and its picker: RECENT (the last ships chosen, the current one
 * pressed), then a search over every ship. Choosing one sends ship.select; Esc, a tap outside or the button again
 * close it, and focus goes back to the button. The picker is fixed to the viewport (the panel's chamfer clip would
 * cut it) and clamped inside it, so it never makes the page scroll sideways.
 */
export function HoldShipPicker(): React.JSX.Element | null {
  const { state, ships, send } = useBca()
  const shipName = state?.shipName ?? null
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  const close = useCallback((refocus: boolean): void => {
    setOpen(false)
    if (refocus) button.current?.focus()
  }, [])

  useEffect(() => {
    if (!open) return
    const outside = (e: Event): void => {
      const t = e.target as Node
      if (button.current?.contains(t) || pop.current?.contains(t)) return
      close(false)
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      close(true)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', key)
    }
  }, [open, close])

  // below the button, right edges lined up, flipped above and clamped 8 px inside the view; kept there when the page
  // scrolls or the view changes size (a tablet keyboard opening), never closed by the list's own scroll
  useLayoutEffect(() => {
    if (!open) return setPos(null)
    const place = (): void => {
      if (!button.current || !pop.current) return
      const a = button.current.getBoundingClientRect()
      const p = pop.current.getBoundingClientRect()
      setPos(placePopover(a, p, { width: window.innerWidth, height: window.innerHeight }, 'right'))
    }
    place()
    window.addEventListener('resize', place)
    document.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      document.removeEventListener('scroll', place, true)
    }
  }, [open])

  if (!shipName) return null
  return (
    <>
      <button
        ref={button}
        type="button"
        className="chip touch-target hold-ship"
        aria-label={`Ship ${shipName} · change ship`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={shipName}
        onClick={() => (open ? close(true) : setOpen(true))}
      >
        <span className="hold-ship-name">{shipName}</span>
        <span className="hold-ship-chevron" aria-hidden="true">
          ▾
        </span>
      </button>
      {open &&
        createPortal(
          <div ref={pop} className="hold-ship-pop" role="dialog" aria-label="Change ship" style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0, visibility: 'hidden' }}>
            <ShipPickerBody ships={ships} shipName={shipName} recent={recentShipNames(state?.recentShips, shipName)} send={send} onChosen={() => close(true)} />
          </div>,
          document.body
        )}
    </>
  )
}

interface BodyProps {
  ships: Ship[]
  shipName: string
  recent: string[]
  send: ReturnType<typeof useBca>['send']
  onChosen: () => void
}

function ShipPickerBody({ ships, shipName, recent, send, onChosen }: BodyProps): React.JSX.Element {
  const { error, busy, run } = useAction()
  const [query, setQuery] = useState('')
  const matches = query.trim() === '' ? [] : filterShips(query, ships)
  const { visible, listRef, sentinel } = useIncrementalList(matches, { resetKey: query })
  const current = useRef<HTMLButtonElement>(null)
  // the current ship's row takes the focus (not the search: a tablet would open its keyboard)
  useEffect(() => current.current?.focus(), [])

  const choose = (name: string): void =>
    void run(async () => {
      const r = await send({ type: 'ship.select', origin: 'user', name })
      if (r.ok) onChosen()
      return r
    }, 'The server rejected the ship')

  const row = (name: string, ref?: React.Ref<HTMLButtonElement>): React.JSX.Element => {
    const ship = ships.find((s) => s.name === name)
    return (
      <li key={name}>
        <button ref={ref} type="button" className="touch-target" disabled={busy} aria-pressed={name === shipName} onClick={() => choose(name)}>
          {ship ? (
            <ShipLine ship={ship} />
          ) : (
            <span className="ship-line">
              <span className="ship-name" title={name}>
                {name}
              </span>
            </span>
          )}
        </button>
      </li>
    )
  }

  return (
    <>
      <h3 className="label">RECENT</h3>
      <ul className="picker-list hold-ship-recent">{recent.map((name) => row(name, name === shipName ? current : undefined))}</ul>
      <input
        className="field-input"
        type="search"
        placeholder="Search ships…"
        aria-label="Search ships"
        value={query}
        {...selectOnFocusProps}
        onChange={(e) => setQuery(e.target.value)}
      />
      {query.trim() !== '' && (
        <ul className="picker-list" ref={listRef}>
          {visible.map((s) => row(s.name))}
          {sentinel}
        </ul>
      )}
      {query.trim() !== '' && matches.length === 0 && <p className="label amber">NO MATCHING SHIP</p>}
      <InlineError text={error} />
    </>
  )
}
