import type { FocusEvent, MouseEvent } from 'react'

/** Focus selects the whole content, so the next keystroke replaces it. */
export function selectAllOnFocus(e: FocusEvent<HTMLInputElement>): void {
  e.currentTarget.select()
}

/**
 * Spread on an editable input. Focus selects everything; the mouseup that ends the focusing click would
 * collapse that selection (browsers place the caret on mouseup), so it is stopped while everything is still
 * selected. A click into an already focused field has collapsed the selection by then and places the caret.
 */
export const selectOnFocusProps = {
  onFocus: selectAllOnFocus,
  onMouseUp: (e: MouseEvent<HTMLInputElement>): void => {
    const el = e.currentTarget
    if (el.value.length > 0 && el.selectionStart === 0 && el.selectionEnd === el.value.length) e.preventDefault()
  }
}
