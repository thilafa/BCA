import { useEffect } from 'react'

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
