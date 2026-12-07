import { useEffect, useRef, useState } from 'react'
import { CONTROLS } from '@core/flight/actions'
import { engageReady } from '@core/flight/hudModel'
import type { ControlId, Half } from '@shared/telemetry'
import { useBca } from '../../BcaProvider'
import { flightSound, readLocalSound } from '../../flight/sound'
import { useTelemetrySelector } from '../../flight/useTelemetry'

export interface ControlPress {
  /** main allows it: the setting is on, the game listed it, and (ENGAGE) the drive is ready or (EJECT, EXIT) this is the PC */
  enabled: boolean
  /** an action of this control is in flight: drawn amber, presses ignored */
  pending: boolean
  /**
   * Sends one press (`flight.action`, never an action name). Ignored while disabled, pending, or while this
   * control's previous press awaits its ack (a double tap is one press). Resolves true when main accepted it.
   */
  press(half?: Half, holdMs?: number): Promise<boolean>
}

const guarded = (id: ControlId): boolean => {
  const c = CONTROLS[id]
  return c.kind === 'request' && c.guarded === true
}

/** What a FLIGHT control may do now, from main's view (`flight.actions`). */
export function useControl(id: ControlId): ControlPress {
  const { flight, local, flightAction, settings } = useBca()
  // ENGAGE sends only when the key is green (main checks the same; without quantum data the key itself is inert)
  const ready = useTelemetrySelector((f) => id !== 'engage' || engageReady(f?.ship ?? null))
  const actions = flight?.actions
  const enabled = actions !== undefined && actions.allowed && actions.available.includes(id) && ready && (local || !guarded(id))
  const pending = actions !== undefined && actions.pending.includes(id)
  const awaiting = useRef(false)
  const press = async (half?: Half, holdMs?: number): Promise<boolean> => {
    if (!enabled || pending || awaiting.current) return false
    awaiting.current = true
    try {
      const ok = (await flightAction(id, half, holdMs)).ok
      // main plays an accepted press on the PC; a tablet plays its own only with LOCAL SOUND on
      if (ok && !local && settings?.flight.sounds !== false && readLocalSound()) flightSound().play('press')
      return ok
    } catch {
      return false
    } finally {
      awaiting.current = false
    }
  }
  return { enabled, pending, press }
}

/**
 * The prototype's `hold`: a pressable control sinks (`.down`) from pointer down until it is released or left, and
 * from Enter / Space down until the key comes up or focus leaves (the keyboard's press travels too; physicality
 * pass, 2026-12-07). A control that cannot be pressed never sinks.
 */
export function usePressMotion(enabled: boolean): {
  down: boolean
  handlers: Pick<React.DOMAttributes<HTMLElement>, 'onPointerDown' | 'onPointerUp' | 'onPointerLeave' | 'onPointerCancel' | 'onKeyDown' | 'onKeyUp' | 'onBlur'>
} {
  const [down, setDown] = useState(false)
  const up = (): void => setDown(false)
  return {
    down: down && enabled,
    handlers: {
      onPointerDown: () => enabled && setDown(true),
      onPointerUp: up,
      onPointerLeave: up,
      onPointerCancel: up,
      onKeyDown: (e) => {
        if (enabled && isPressKey(e.key)) setDown(true)
      },
      onKeyUp: (e) => {
        if (isPressKey(e.key)) up()
      },
      onBlur: up
    }
  }
}

/** the keys that press a focused button */
export const isPressKey = (key: string): boolean => key === 'Enter' || key === ' '

/** A class name that shows for `ms` after `show()` (the request ring, the ping's sonar), cleared on unmount. */
export function useFlash(ms: number): [string | null, (cls: string) => void] {
  const [cls, setCls] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current)
    },
    []
  )
  const show = (c: string): void => {
    if (timer.current !== null) clearTimeout(timer.current)
    setCls(c)
    timer.current = setTimeout(() => {
      timer.current = null
      setCls(null)
    }, ms)
  }
  return [cls, show]
}

export const classes = (...names: (string | false | null | undefined)[]): string => names.filter(Boolean).join(' ')
