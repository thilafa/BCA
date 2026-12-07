import { useImperativeHandle, useRef, type Ref } from 'react'
import { NONE } from '@core/flight/format'
import { writeText } from './instrument'

export interface ReadoutHandle {
  /** Shows `text`; `—` marks the window unavailable. */
  set(text: string): void
}

/**
 * A named reading in a recessed window, written imperatively on each frame (no React state per frame). `long`: a text
 * longer than this many characters marks the window `.long` (the wallet steps down a size so it keeps to one line).
 */
export function Readout({ label, unit, testId, long, ref }: { label: string; unit?: string; testId: string; long?: number; ref: Ref<ReadoutHandle> }): React.JSX.Element {
  const win = useRef<HTMLDivElement>(null)
  useImperativeHandle(
    ref,
    () => ({
      set(text) {
        writeText(win.current, text)
        win.current?.classList.toggle('na', text === NONE)
        if (long !== undefined) win.current?.classList.toggle('long', text.length > long)
      }
    }),
    [long]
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
