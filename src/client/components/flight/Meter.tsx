import { useImperativeHandle, useRef, type CSSProperties, type Ref } from 'react'
import { fmtPercent, type MeterLevel } from '@core/flight/format'
import { writeText } from './instrument'

export interface MeterHandle {
  /**
   * Lights `ratio` of the segments, clamped to 0..1 (none for `null` or a non-number, which also marks the meter
   * `na`); `level` colours them.
   */
  set(ratio: number | null, level?: MeterLevel | null): void
}

const LEVEL_COLOR: Record<MeterLevel, string | null> = { ok: null, low: 'var(--amber)', critical: 'var(--red)' }

/**
 * A segmented meter in a recessed slot with its tick scale (the prototype's `track()`), and a percent window
 * unless `nov`. `lead` is the larger leading meter (Hull).
 */
export function Meter({
  label,
  segments = 10,
  lead = false,
  nov = false,
  testId,
  ref
}: {
  label: string
  segments?: number
  lead?: boolean
  nov?: boolean
  testId: string
  ref: Ref<MeterHandle>
}): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const win = useRef<HTMLDivElement>(null)
  useImperativeHandle(
    ref,
    () => ({
      set(raw, level = null) {
        const ratio = raw !== null && Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : null
        const lit = ratio === null ? 0 : Math.round(ratio * segments)
        track.current?.childNodes.forEach((seg, i) => (seg as HTMLElement).classList.toggle('on', i < lit))
        const el = root.current
        if (!el) return
        el.classList.toggle('na', ratio === null)
        if (level === null) delete el.dataset.level
        else el.dataset.level = level
        const color = level === null ? null : LEVEL_COLOR[level]
        if (color === null) el.style.removeProperty('--c')
        else el.style.setProperty('--c', color)
        writeText(win.current, fmtPercent(ratio))
      }
    }),
    [segments]
  )
  const slotStyle = segments === 10 ? undefined : ({ '--n': segments } as CSSProperties)
  return (
    <div className={`meter${lead ? ' lead' : ''}${nov ? ' nov' : ''} na`} data-testid={testId} ref={root}>
      <span>{label}</span>
      <div className="slot" style={slotStyle}>
        <div className="track" ref={track}>
          {Array.from({ length: segments }, (_, i) => (
            <i key={i} />
          ))}
        </div>
        <div className="ticks">
          {Array.from({ length: 11 }, (_, i) => (
            <u key={i} />
          ))}
        </div>
      </div>
      {!nov && (
        <div className="win" ref={win}>
          {fmtPercent(null)}
        </div>
      )}
    </div>
  )
}
