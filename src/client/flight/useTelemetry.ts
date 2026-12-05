import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import type { HudFrame } from '@shared/telemetry'
import { useBca } from '../BcaProvider'

/** Holds a telemetry subscription while the calling component is mounted (the FLIGHT tab). */
export function useTelemetrySubscription(): void {
  const { telemetry } = useBca()
  useEffect(() => telemetry.subscribeTelemetry(), [telemetry])
}

/** The selected part of the latest frame; re-renders only when it changes (`equals`, default `Object.is`). */
export function useTelemetrySelector<T>(select: (f: HudFrame | null) => T, equals: (a: T, b: T) => boolean = Object.is): T {
  const { telemetry } = useBca()
  const selectRef = useRef(select)
  const equalsRef = useRef(equals)
  selectRef.current = select
  equalsRef.current = equals
  const last = useRef<{ frame: HudFrame | null; select: (f: HudFrame | null) => T; value: T } | null>(null)
  const getSnapshot = useCallback((): T => {
    const frame = telemetry.telemetryFrame
    const prev = last.current
    const sel = selectRef.current
    // the cache holds for the same frame and the same selector; a new selector (e.g. a changed prop) recomputes
    if (prev && prev.frame === frame && prev.select === sel) return prev.value
    const next = sel(frame)
    // keep the previous reference while the value is equal, so React sees no change
    const value = prev && equalsRef.current(prev.value, next) ? prev.value : next
    last.current = { frame, select: sel, value }
    return value
  }, [telemetry])
  return useSyncExternalStore(telemetry.onTelemetry, getSnapshot)
}

/** Calls `fn` with the current frame on mount and with every frame after, without re-rendering (for instruments). */
export function useTelemetryFrame(fn: (f: HudFrame | null) => void): void {
  const { telemetry } = useBca()
  const fnRef = useRef(fn)
  fnRef.current = fn
  useEffect(() => {
    fnRef.current(telemetry.telemetryFrame)
    return telemetry.onTelemetry((f) => fnRef.current(f))
  }, [telemetry])
}
