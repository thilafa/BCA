import { useEffect, useRef } from 'react'

/** what on screen takes the Esc before the BCA menu: a dialog, or anything marked `data-esc-claim` */
export const ESC_CLAIM_SELECTOR = '[role="dialog"], dialog[open], [data-esc-claim]'

/**
 * While `active`, something on screen that Esc would cancel (a pinned HOLD item, a move under way, an open map card)
 * claims the Esc, so the BCA menu leaves it alone. For state that has no DOM element of its own (a canvas scene, a
 * hook), the claim is a hidden marker in the document.
 */
export function useEscClaim(active: boolean): void {
  useEffect(() => {
    if (!active) return
    const mark = document.createElement('span')
    mark.hidden = true
    mark.setAttribute('data-esc-claim', '')
    document.body.appendChild(mark)
    return () => mark.remove()
  }, [active])
}

/** the side panels open (useEscClose), oldest first: an Esc closes the newest only */
const openPanels: object[] = []

/** a modal dialog is up (the guide, the notices, the + CONTRACT chooser, the BCA menu): its Esc, not a panel's */
function modalOpen(): boolean {
  if (document.querySelector('[aria-modal="true"]')) return true
  return Array.from(document.querySelectorAll('dialog[open]')).some((el) => {
    try {
      return el.matches(':modal')
    } catch {
      return false
    }
  })
}

/** a field outside every dialog: its Esc cancels an edit there (the Manifest's inline SCU), not a panel */
function editingOutsideDialog(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') !== null &&
    target.closest('[role="dialog"], dialog') === null
  )
}

/**
 * Esc closes a non-modal side panel (contract detail, NEW CONTRACT / Quick Fix, the read reviews, STOP DONE) as its ×
 * or CANCEL does, while `active`. Only the newest panel open closes. The Esc stays with what else is up, decided at
 * the capture phase before any handler runs: a modal dialog (it closes that first; the BCA menu stops its own Esc
 * before it gets here), anything marked `data-esc-claim` (a help tip, a HOLD pin or move, a map card), a field outside
 * the panels. An Esc used up (preventDefault, or stopped like a Stepper's cancelled edit) and a held key's repeats
 * close nothing. The panel's Esc is used up, so the BCA menu does not open on it either.
 */
export function useEscClose(onClose: () => void, active = true): void {
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    if (!active) return
    const me = {}
    openPanels.push(me)
    let takenAtStart = false
    const capture = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') takenAtStart = modalOpen() || document.querySelector('[data-esc-claim]') !== null || editingOutsideDialog(e.target)
    }
    const bubble = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.repeat || e.defaultPrevented || takenAtStart || openPanels.at(-1) !== me) return
      e.preventDefault()
      close.current()
    }
    window.addEventListener('keydown', capture, true)
    window.addEventListener('keydown', bubble)
    return () => {
      window.removeEventListener('keydown', capture, true)
      window.removeEventListener('keydown', bubble)
      openPanels.splice(openPanels.indexOf(me), 1)
    }
  }, [active])
}
