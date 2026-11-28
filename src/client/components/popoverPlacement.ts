const MARGIN = 8
const GAP = 6

/**
 * Where a viewport-fixed popover goes: below the anchor, flipped above when it would cross the bottom margin,
 * and clamped 8 px inside the view. `align` 'left' lines the popover's left edge up with the anchor's left edge;
 * 'right' lines up the right edges.
 */
export function placePopover(
  anchor: DOMRect,
  pop: { width: number; height: number },
  view: { width: number; height: number },
  align: 'left' | 'right'
): { top: number; left: number; above: boolean } {
  const wanted = align === 'left' ? anchor.left : anchor.right - pop.width
  const left = Math.max(MARGIN, Math.min(wanted, view.width - pop.width - MARGIN))
  const below = anchor.bottom + GAP
  const above = below + pop.height > view.height - MARGIN
  const top = Math.max(MARGIN, above ? anchor.top - GAP - pop.height : below)
  return { top, left, above }
}
