import { useId } from 'react'

/**
 * The glass over a dial face (physicality pass, 2026-12-07): the faint scanlines and slight inner vignette the CSS
 * lays over the keycaps display windows, drawn in the dial's SVG as the last thing on its face. Keycaps only (`c-only`),
 * still, and never hit by the pointer.
 */
export function DialGlass({ cx, cy, r }: { cx: number; cy: number; r: number }): React.JSX.Element {
  // useId's characters are not all valid in a url(#…) reference
  const id = `fl-glass${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  return (
    <g className="c-only" pointerEvents="none" aria-hidden="true">
      <defs>
        <pattern id={`${id}-s`} width={4} height={3} patternUnits="userSpaceOnUse">
          <rect width={4} height={1} fill="#fff" fillOpacity={0.035} />
        </pattern>
        <radialGradient id={`${id}-v`} cx=".5" cy=".45" r=".5">
          <stop offset=".62" stopColor="#000" stopOpacity={0} />
          <stop offset="1" stopColor="#000" stopOpacity={0.3} />
        </radialGradient>
      </defs>
      <circle cx={cx} cy={cy} r={r} fill={`url(#${id}-s)`} />
      <circle cx={cx} cy={cy} r={r} fill={`url(#${id}-v)`} />
    </g>
  )
}
