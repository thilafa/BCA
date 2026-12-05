import { useImperativeHandle, useRef, type Ref } from 'react'
import { NONE } from '@core/flight/format'
import { writeText } from './instrument'

export interface ReadoutHandle {
  /** Shows `text`; `—` marks the window unavailable. */
  set(text: string): void
}

/** A named reading in a recessed window, written imperatively on each frame (no React state per frame). */
export function Readout({ label, unit, testId, ref }: { label: string; unit?: string; testId: string; ref: Ref<ReadoutHandle> }): React.JSX.Element {
  const win = useRef<HTMLDivElement>(null)
  useImperativeHandle(
    ref,
    () => ({
      set(text) {
        writeText(win.current, text)
        win.current?.classList.toggle('na', text === NONE)
      }
    }),
    []
  )
  return (
    <div className="ro">
      <small>{label}</small>
      <div className="win na" ref={win} data-testid={testId}>
        {NONE}
        {unit !== undefined && <em>{unit}</em>}
      </div>
    </div>
  )
}
