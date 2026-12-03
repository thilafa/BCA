import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { OVERLAY_SYMBOL } from '@shared/overlaySymbol'
import { CARD_SIZES } from './overlayModel'

/** A piece's rendered size, in fractions of the display (the overlay window is the display). */
export interface PieceSize {
  width: number
  height: number
}

const NO_SIZE: PieceSize = { width: 0, height: 0 }

/** The size a piece is drawn at, followed as it changes; 0 × 0 until measured (or where nothing lays out). */
export function usePieceSize(): [PieceSize, (el: HTMLElement | null) => void] {
  const [size, setSize] = useState<PieceSize>(NO_SIZE)
  const observer = useRef<ResizeObserver | null>(null)
  const ref = useCallback((el: HTMLElement | null) => {
    observer.current?.disconnect()
    observer.current = null
    if (!el || typeof ResizeObserver !== 'function') return
    const measure = (): void => {
      const r = el.getBoundingClientRect()
      const next = { width: r.width / window.innerWidth, height: r.height / window.innerHeight }
      setSize((s) => (s.width === next.width && s.height === next.height ? s : next))
    }
    observer.current = new ResizeObserver(measure)
    observer.current.observe(el)
  }, [])
  return [size, ref]
}

export interface DragHandleProps {
  label: string
  className: string
  children?: ReactNode
  /** while the pointer is down: how far it moved, in fractions of the display */
  onMove(dx: number, dy: number): void
  /** released: the final move, once */
  onEnd(dx: number, dy: number): void
  /** the drag was lost (the window lost the pointer): nothing to save */
  onCancel(): void
}

/** A grip that reports a pointer drag in fractions of the display: the DRAG tab and the card's corner handle. */
export function DragHandle({ label, className, children, onMove, onEnd, onCancel }: DragHandleProps): React.JSX.Element {
  const start = useRef<{ id: number; x: number; y: number } | null>(null)
  const delta = (e: React.PointerEvent): [number, number] => [(e.clientX - start.current!.x) / window.innerWidth, (e.clientY - start.current!.y) / window.innerHeight]
  const mine = (e: React.PointerEvent): boolean => start.current !== null && start.current.id === e.pointerId
  return (
    <button
      type="button"
      className={className}
      aria-label={label}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        start.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
        e.currentTarget.setPointerCapture?.(e.pointerId)
        e.preventDefault()
      }}
      onPointerMove={(e) => {
        if (mine(e)) onMove(...delta(e))
      }}
      onPointerUp={(e) => {
        if (!mine(e)) return
        const [dx, dy] = delta(e)
        start.current = null
        onEnd(dx, dy)
      }}
      onPointerCancel={(e) => {
        if (!mine(e)) return
        start.current = null
        onCancel()
      }}
    >
      {children}
    </button>
  )
}

/** S / M / L: the card's preset widths; the one in force is pressed. */
export function CardSizes({ width, onWidth }: { width: number; onWidth(width: number): void }): React.JSX.Element {
  return (
    <div className="segmented overlay-sizes" role="group" aria-label="Card size">
      {(Object.keys(CARD_SIZES) as (keyof typeof CARD_SIZES)[]).map((k) => {
        const on = Math.abs(width - CARD_SIZES[k]) < 1e-9
        return (
          <button key={k} type="button" className={on ? 'on' : ''} aria-pressed={on} onClick={() => onWidth(CARD_SIZES[k])}>
            {k}
          </button>
        )
      })}
    </div>
  )
}

export interface CornerSymbolProps {
  editing: boolean
  onClick(): void
}

/** where the symbol is drawn: the square the PC watches the pointer over (OVERLAY_SYMBOL) */
const SYMBOL_STYLE = { left: OVERLAY_SYMBOL.left, bottom: OVERLAY_SYMBOL.bottom, width: OVERLAY_SYMBOL.size, height: OVERLAY_SYMBOL.size }

/**
 * The small symbol in the bottom-left corner, always there while the overlay is on: while playing, the PC lets the
 * window take the click only while the pointer is over it; clicking it asks for edit mode, and in edit mode opens the
 * menu.
 */
export function CornerSymbol({ editing, onClick }: CornerSymbolProps): React.JSX.Element {
  return (
    <button type="button" className={`overlay-symbol${editing ? ' editing' : ''}`} style={SYMBOL_STYLE} aria-label="BCA OVERLAY" onClick={onClick}>
      <img src="/icon.svg" alt="" draggable={false} />
    </button>
  )
}

export interface OverlayMenuProps {
  bar: boolean
  card: boolean
  hologram: boolean
  opacity: number
  /** a stop is held: NEXT STOP releases it */
  held: boolean
  onBar(on: boolean): void
  onCard(on: boolean): void
  onHologram(on: boolean): void
  /** resolves whether the PC took it */
  onOpacity(opacity: number): Promise<boolean>
  onNextStop(): void
  onDone(): void
}

const pctOf = (v: number): string => `${Math.round(v * 100)} %`

/** The edit menu on the corner symbol: the pieces and the hologram on / off, the playing opacity, NEXT STOP, DONE. */
export function OverlayMenu(p: OverlayMenuProps): React.JSX.Element {
  // the slider's value while it is moved: sent once, when it is let go (the input's change event, wherever the pointer
  // is released; a key press changes it at once); a refused save shows the saved value again
  const [opacity, setOpacity] = useState<number | null>(null)
  useEffect(() => setOpacity(null), [p.opacity])
  const sent = useRef<number | null>(null)
  const slider = useRef<HTMLInputElement | null>(null)
  const commit = useRef<() => void>(() => undefined)
  commit.current = (): void => {
    const value = Number(slider.current?.value)
    if (!Number.isFinite(value) || value === p.opacity || value === sent.current) return
    sent.current = value
    void p.onOpacity(value).then((ok) => {
      if (ok || sent.current !== value) return
      sent.current = null
      setOpacity(null)
    })
  }
  useEffect(() => {
    sent.current = null
  }, [p.opacity])
  useEffect(() => {
    const el = slider.current
    if (!el) return
    const change = (): void => commit.current()
    el.addEventListener('change', change)
    return () => el.removeEventListener('change', change)
  }, [])
  const toggle = (label: string, on: boolean, set: (on: boolean) => void): React.JSX.Element => (
    <button type="button" role="menuitemcheckbox" aria-checked={on} className={on ? 'on' : ''} onClick={() => set(!on)}>
      {label} · {on ? 'ON' : 'OFF'}
    </button>
  )
  const shown = opacity ?? p.opacity
  return (
    <div className="overlay-menu" role="menu" aria-label="OVERLAY">
      {toggle('NEXT-STOP BAR', p.bar, p.onBar)}
      {toggle('HOLD', p.card, p.onCard)}
      {toggle('HOLOGRAM', p.hologram, p.onHologram)}
      <label className="overlay-opacity">
        <span className="label">PLAYING OPACITY</span>
        <input
          type="range"
          aria-label="OPACITY"
          min={0.15}
          max={1}
          step={0.05}
          value={shown}
          ref={slider}
          onChange={(e) => setOpacity(Number(e.target.value))}
          onBlur={() => commit.current()}
        />
        <span className="mono">{pctOf(shown)}</span>
      </label>
      {p.held && (
        <button type="button" role="menuitem" className="primary" onClick={p.onNextStop}>
          NEXT STOP
        </button>
      )}
      <button type="button" role="menuitem" onClick={p.onDone}>
        DONE
      </button>
    </div>
  )
}
