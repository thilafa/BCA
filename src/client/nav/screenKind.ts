import type { ScreenKind } from '@shared/protocol'

export interface ScreenKindInput {
  /** this connection is from the PC running BCA */
  local: boolean
  userAgent: string
  /** navigator.maxTouchPoints: 0 on a desktop without a touch screen */
  maxTouchPoints: number
  /** the shorter side of the device's screen, in CSS pixels */
  shortSide: number
}

/** below this short side an unknown touch device is a phone */
const PHONE_MAX_SHORT_SIDE = 600

/**
 * What kind of screen this is, for the Connections view: a window on the PC, else what the browser says it runs on.
 * iPadOS asks for desktop pages as a Mac: a "Macintosh" with a touch screen is an iPad.
 */
export function screenKind({ local, userAgent, maxTouchPoints, shortSide }: ScreenKindInput): ScreenKind {
  if (local) return 'window'
  if (/iPhone|iPod|Windows Phone|Android.*Mobile/i.test(userAgent)) return 'phone'
  if (/iPad|Tablet|Android|Silk|Kindle/i.test(userAgent)) return 'tablet'
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return 'tablet'
  if (/Mobile/i.test(userAgent)) return 'phone'
  if (maxTouchPoints > 0) return shortSide < PHONE_MAX_SHORT_SIDE ? 'phone' : 'tablet'
  return 'browser'
}

/** this page's screen kind */
export function thisScreenKind(local: boolean): ScreenKind {
  const nav = typeof navigator === 'undefined' ? null : navigator
  const scr = typeof screen === 'undefined' ? null : screen
  return screenKind({
    local,
    userAgent: nav?.userAgent ?? '',
    maxTouchPoints: nav?.maxTouchPoints ?? 0,
    shortSide: scr ? Math.min(scr.width, scr.height) : 0
  })
}
