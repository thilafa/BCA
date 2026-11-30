import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'

/**
 * Every banner goes away (owner rule, 2026-11-30): a confirmation by itself after CONFIRMATION_BANNER_MS (and ✕),
 * an error by itself after ERROR_BANNER_MS (and DISMISS), and one for something still pending (a contract with no
 * objectives, ALL DELIVERED, a route or hold warning) only by DISMISS, until its situation changes (useDismissed).
 * The inventory is tests/client/bannerAudit.test.ts.
 */

/** how long a confirmation stays: ADDED / UPDATED / LOADED, RUN ARCHIVED, ROUTE RECALCULATED, NOTHING TO UNDO */
export const CONFIRMATION_BANNER_MS = 10_000
/** how long an error stays: READ FAILED, READ TIMED OUT, a refused change */
export const ERROR_BANNER_MS = 30_000

/**
 * Calls `hide` `ms` after `active` turns true, and again `ms` after each change of `key` while active (a new message
 * starts its own time). The RUN ARCHIVED timer, shared by every banner that goes by itself.
 */
export function useAutoHide(active: boolean, ms: number, hide: () => void, key?: unknown): void {
  const latest = useRef(hide)
  latest.current = hide
  useEffect(() => {
    if (!active) return
    const timer = setTimeout(() => latest.current(), ms)
    return () => clearTimeout(timer)
  }, [active, ms, key])
}

export interface ErrorBannerProps {
  text: string | null | undefined
  /** clears the error where it is kept; without it the banner only hides itself until another text comes */
  onDismiss?: () => void
  tone?: 'red' | 'amber'
  /** the DISMISS button's accessible name, when a screen has several */
  dismissLabel?: string
}

/** An error banner: DISMISS, and it goes by itself after ERROR_BANNER_MS. Another text shows again. */
export function ErrorBanner({ text, onDismiss, tone = 'red', dismissLabel }: ErrorBannerProps): React.JSX.Element | null {
  const [hidden, setHidden] = useState<string | null>(null)
  useEffect(() => {
    if (!text) setHidden(null)
  }, [text])
  const shown = text && text !== hidden ? text : null
  const hide = (): void => {
    setHidden(shown)
    onDismiss?.()
  }
  useAutoHide(shown !== null, ERROR_BANNER_MS, hide, shown)
  if (shown === null) return null
  return (
    <div className={`banner ${tone}`} role="alert">
      <span>{shown}</span>
      <button type="button" className="touch-target" aria-label={dismissLabel} onClick={hide}>
        DISMISS
      </button>
    </div>
  )
}

/** `<scope>|<key>` → the situation (signature) the owner dismissed; per page load, on this device only */
const dismissed = new Map<string, string>()
const listeners = new Set<() => void>()
let version = 0
const changed = (): void => {
  version++
  for (const l of listeners) l()
}
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** Forgets every dismissal (tests). */
export function clearDismissed(): void {
  dismissed.clear()
  changed()
}

/**
 * DISMISS for banners of something still pending. `live` maps each banner shown in `scope` now to its situation (a
 * signature: what it says). A dismissed banner stays hidden while its situation is the same; once it changes, or the
 * banner goes away (the contract gained objectives, a warning cleared), the dismissal is dropped, so it shows again
 * when it comes back. Kept in memory on this device: a reload shows everything again.
 */
export function useDismissed(scope: string, live: Readonly<Record<string, string>>): { isDismissed: (key: string) => boolean; dismiss: (key: string) => void } {
  useSyncExternalStore(subscribe, () => version)
  const liveKey = JSON.stringify(live)
  useEffect(() => {
    const now = JSON.parse(liveKey) as Record<string, string>
    let pruned = false
    for (const [k, signature] of dismissed) {
      if (!k.startsWith(`${scope}|`)) continue
      if (now[k.slice(scope.length + 1)] !== signature) {
        dismissed.delete(k)
        pruned = true
      }
    }
    if (pruned) changed()
  }, [scope, liveKey])
  const isDismissed = (key: string): boolean => live[key] !== undefined && dismissed.get(`${scope}|${key}`) === live[key]
  const liveRef = useRef(live)
  liveRef.current = live
  const dismiss = useCallback(
    (key: string): void => {
      const signature = liveRef.current[key]
      if (signature === undefined) return
      dismissed.set(`${scope}|${key}`, signature)
      changed()
    },
    [scope]
  )
  return { isDismissed, dismiss }
}
