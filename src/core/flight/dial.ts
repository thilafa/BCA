import type { ShipSpeeds } from '../data/reference'
import type { ShipFrame } from '@shared/telemetry'

export type DialMode = 'scm' | 'nav'

/** the speed dial's scale in m/s: ticks every `minor`, numbers every `major`, the sweep ends at `end` */
export interface DialScale {
  end: number
  major: number
  minor: number
  redLine: number
  /** the SCM -> boost band in SCM mode; NAV has none */
  band: [number, number] | null
}

const MAJOR_STEPS = [50, 100, 200, 250, 500]

/** the first step that puts the top within six major divisions (prototype `nice`) */
function majorStep(top: number): number {
  return MAJOR_STEPS.find((step) => top / step <= 6.01) ?? 1000
}

export function dialScale(speeds: ShipSpeeds, mode: DialMode): DialScale {
  const top = mode === 'scm' ? speeds.boost : speeds.max
  const major = majorStep(top)
  return {
    end: Math.ceil(top / major) * major,
    major,
    minor: major / 5,
    redLine: mode === 'scm' ? speeds.scm : speeds.max,
    band: mode === 'scm' ? [speeds.scm, speeds.boost] : null
  }
}

/** speed must stay above boost this long before SCM is inferred to have become NAV */
export const NAV_HOLD_MS = 1000
/** speed must stay below SCM this long before NAV is inferred to have become SCM */
export const SCM_HOLD_MS = 2000

/** the inferred master mode and the switch being held for: `candidate` equals `mode` and `since` is null when nothing is pending */
export interface ModeState {
  mode: DialMode
  candidate: DialMode
  since: number | null
}

export function initialMode(): ModeState {
  return { mode: 'scm', candidate: 'scm', since: null }
}

/** the speed is only evidence while it is clear of both thresholds; between them, or unknown, nothing is pending */
export function stepMode(s: ModeState, speed: number | null, speeds: ShipSpeeds, nowMs: number): ModeState {
  const settled: ModeState = { mode: s.mode, candidate: s.mode, since: null }
  if (speed === null) return settled
  const candidate: DialMode | null = speed > speeds.boost ? 'nav' : speed < speeds.scm ? 'scm' : null
  if (candidate === null || candidate === s.mode) return settled
  if (s.candidate !== candidate || s.since === null) return { mode: s.mode, candidate, since: nowMs }
  const hold = candidate === 'nav' ? NAV_HOLD_MS : SCM_HOLD_MS
  if (nowMs - s.since >= hold) return { mode: candidate, candidate, since: null }
  return s
}

/**
 * The mode the QDRV annunciator implies: NAV turns the quantum drive's lamp on and SCM turns it off (community finding,
 * SpartanWolf on 4.10.3; pinadesign infers NAV the same way). `off` is SCM, any other known state NAV; null without
 * the warnings or with the lamp unavailable.
 */
export function modeFromQdrv(warnings: ShipFrame['warnings']): DialMode | null {
  const qdrv = warnings?.qdrv ?? null
  if (qdrv === null) return null
  return qdrv === 'off' ? 'scm' : 'nav'
}

/**
 * The dial's scale mode: the game's reported mode (5.0), else the QDRV annunciator's (immediate, no hold), else the
 * mode inferred from the speed while both are unknown.
 */
export function effectiveMode(reported: 'nav' | 'scm' | null, fromQdrv: DialMode | null, inferred: DialMode): DialMode {
  return reported ?? fromQdrv ?? inferred
}
