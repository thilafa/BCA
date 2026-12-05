import { createElement } from 'react'

/**
 * The icons of the FLIGHT ship view, copied from docs/design/flight-hud/prototype.html: the keys' line icons drawn
 * for the prototype on a 24 grid (its `ICO`), and the request and radar icons from Phosphor Icons, regular weight
 * (MIT, see THIRD_PARTY_NOTICES.md) on a 256 grid. Only the icons the ship view uses.
 */
const KEY = '0 0 24 24'
const PHOSPHOR = '0 0 256 256'

export const ICONS = {
  zap: { viewBox: KEY, body: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>' },
  shield: { viewBox: KEY, body: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>' },
  flame: { viewBox: KEY, body: '<path d="M12 3c3 4 5 6 5 10a5 5 0 0 1-10 0c0-2 1-3 2-5 1 2 2 2 3 2 0-3-1-5 0-7z"/>' },
  cross: { viewBox: KEY, body: '<circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>' },
  gear: { viewBox: KEY, body: '<path d="M12 3v9M7 8l5 5 5-5"/><circle cx="12" cy="18" r="3"/>' },
  vtol: { viewBox: KEY, body: '<path d="M12 20V6M7 11l5-5 5 5M4 21h16"/>' },
  door: { viewBox: KEY, body: '<path d="M6 3h12v18H6zM14 12h.01"/>' },
  lock: { viewBox: KEY, body: '<path d="M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3"/>' },
  bulb: { viewBox: KEY, body: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10c1 1 1.5 2 1.5 3h5c0-1 .5-2 1.5-3a6 6 0 0 0-4-10z"/>' },
  split: { viewBox: KEY, body: '<path d="M12 4v16M3 12h5M5 9l3 3-3 3M21 12h-5M19 9l-3 3 3 3"/>' },
  gauge: { viewBox: KEY, body: '<path d="M4 17a8 8 0 0 1 16 0M12 17l4-6"/>' },
  waves: { viewBox: KEY, body: '<path d="M5 14a7 7 0 0 1 14 0M8.5 14a3.5 3.5 0 0 1 7 0M12 14v.01"/>' },
  target: { viewBox: KEY, body: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.5"/>' },
  'airplane-landing': { viewBox: PHOSPHOR, body: '<path d="M256,216a8,8,0,0,1-8,8H104a8,8,0,0,1,0-16H248A8,8,0,0,1,256,216Zm-26.16-24.3L53.21,142.24A40.12,40.12,0,0,1,24,103.72V48A16,16,0,0,1,45.06,32.82l5.47,1.82a8,8,0,0,1,5,4.87L66.13,68.88,96,77.39V48a16,16,0,0,1,21.06-15.18l5.47,1.82a8,8,0,0,1,4.85,4.5l22.5,53.63,60.84,17A40.13,40.13,0,0,1,240,148.32V184a8,8,0,0,1-10.16,7.7ZM224,148.32a24.09,24.09,0,0,0-17.58-23.13l-64.57-18a8,8,0,0,1-5.23-4.61L114,48.67,112,48V88a8,8,0,0,1-10.19,7.7l-44-12.54a8,8,0,0,1-5.33-5L41.79,48.59,40,48v55.72a24.09,24.09,0,0,0,17.53,23.12L224,173.45Z"/>' },
  'crosshair-simple': { viewBox: PHOSPHOR, body: '<path d="M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm8,191.63V184a8,8,0,0,0-16,0v31.63A88.13,88.13,0,0,1,40.37,136H72a8,8,0,0,0,0-16H40.37A88.13,88.13,0,0,1,120,40.37V72a8,8,0,0,0,16,0V40.37A88.13,88.13,0,0,1,215.63,120H184a8,8,0,0,0,0,16h31.63A88.13,88.13,0,0,1,136,215.63Z"/>' },
  'chat-circle-dots': { viewBox: PHOSPHOR, body: '<path d="M140,128a12,12,0,1,1-12-12A12,12,0,0,1,140,128ZM84,116a12,12,0,1,0,12,12A12,12,0,0,0,84,116Zm88,0a12,12,0,1,0,12,12A12,12,0,0,0,172,116Zm60,12A104,104,0,0,1,79.12,219.82L45.07,231.17a16,16,0,0,1-20.24-20.24l11.35-34.05A104,104,0,1,1,232,128Zm-16,0A88,88,0,1,0,51.81,172.06a8,8,0,0,1,.66,6.54L40,216,77.4,203.53a7.85,7.85,0,0,1,2.53-.42,8,8,0,0,1,4,1.08A88,88,0,0,0,216,128Z"/>' },
  broadcast: { viewBox: PHOSPHOR, body: '<path d="M128,88a40,40,0,1,0,40,40A40,40,0,0,0,128,88Zm0,64a24,24,0,1,1,24-24A24,24,0,0,1,128,152Zm73.71,7.14a80,80,0,0,1-14.08,22.2,8,8,0,0,1-11.92-10.67,63.95,63.95,0,0,0,0-85.33,8,8,0,1,1,11.92-10.67,80.08,80.08,0,0,1,14.08,84.47ZM69,103.09a64,64,0,0,0,11.26,67.58,8,8,0,0,1-11.92,10.67,79.93,79.93,0,0,1,0-106.67A8,8,0,1,1,80.29,85.34,63.77,63.77,0,0,0,69,103.09ZM248,128a119.58,119.58,0,0,1-34.29,84,8,8,0,1,1-11.42-11.2,103.9,103.9,0,0,0,0-145.56A8,8,0,1,1,213.71,44,119.58,119.58,0,0,1,248,128ZM53.71,200.78A8,8,0,1,1,42.29,212a119.87,119.87,0,0,1,0-168,8,8,0,1,1,11.42,11.2,103.9,103.9,0,0,0,0,145.56Z"/>' }
} satisfies Record<string, { viewBox: string; body: string }>

export type IconName = keyof typeof ICONS

/** An icon as the prototype draws it: `ico` stroked line art, `ico pf` for a filled Phosphor glyph. */
export function Icon({ name }: { name: IconName }): React.JSX.Element {
  const icon = ICONS[name]
  return createElement('svg', {
    className: icon.viewBox === PHOSPHOR ? 'ico pf' : 'ico',
    viewBox: icon.viewBox,
    'aria-hidden': true,
    dangerouslySetInnerHTML: { __html: icon.body }
  })
}
