import { useEffect, useRef } from 'react'

/** what Tab can reach inside a modal */
export const TABBABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Tab and Shift+Tab stay inside an open modal (aria-modal): past the last control back to the first, and back */
export function trapTab(e: React.KeyboardEvent<HTMLElement>): void {
  if (e.key !== 'Tab') return
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(TABBABLE))
  const first = items[0]
  const last = items.at(-1)
  if (!first || !last) return
  if (e.shiftKey && (document.activeElement === first || !e.currentTarget.contains(document.activeElement))) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault()
    first.focus()
  }
}

export interface ModalFocusOptions {
  /** where the focus goes on open */
  initial: () => HTMLElement | null
  /** where it goes back on close; by default the element that had it when the modal opened */
  returnTo?: () => HTMLElement | null
  /** false: no focus ring for the opening focus (it comes from a script) until a key moves it */
  focusVisible?: boolean
}

/**
 * A modal's focus (the BCA menu, the + CONTRACT chooser): it moves in when `open` turns true, and on close goes back
 * to `returnTo` (or the opener), unless what the modal opened took it meanwhile. Pair with `trapTab` on the modal.
 */
export function useModalFocus(open: boolean, opts: ModalFocusOptions): void {
  const latest = useRef(opts)
  latest.current = opts
  useEffect(() => {
    if (!open) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const { initial, focusVisible } = latest.current
    initial()?.focus(focusVisible === false ? { focusVisible: false } : undefined)
    return () => {
      const at = document.activeElement
      if (at !== null && at !== document.body && at.isConnected) return
      const back = latest.current.returnTo ? latest.current.returnTo() : opener
      if (back?.isConnected) back.focus()
    }
  }, [open])
}

/**
 * A side drawer (role=dialog, not modal: Esc closes it, the page stays usable): while `open`, the focus moves into the
 * drawer itself (give it tabIndex={-1}; no ring for a scripted focus) and, when it closes, back to what opened it.
 * Returns the ref for the drawer's element.
 */
export function useDrawerFocus<T extends HTMLElement = HTMLElement>(open = true): React.RefObject<T | null> {
  const ref = useRef<T>(null)
  useModalFocus(open, { initial: () => ref.current, focusVisible: false })
  return ref
}
