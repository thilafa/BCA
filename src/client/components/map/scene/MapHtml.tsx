import { Html } from '@react-three/drei'
import type { ComponentProps } from 'react'
import { useHtmlTarget } from '../../hold/htmlTarget'

export type MapHtmlProps = Omit<ComponentProps<typeof Html>, 'portal' | 'wrapperClass' | 'pointerEvents'>

/**
 * drei `Html` pinned to the canvas wrapper (see hold/htmlTarget), whose wrapper divs never take the
 * pointer. drei applies its `pointerEvents` prop only in `transform` mode; otherwise its two wrapper
 * divs stay hit-testable and, stacked over the canvas, swallow every click and wheel on a stop's badge
 * or label. With `.map-html { pointer-events: none }` (inherited) a click there reaches the canvas and
 * the marker's pick square; only content that opts in (a card, a tooltip, the FOCUS chip) takes it.
 */
export function MapHtml(props: MapHtmlProps): React.JSX.Element {
  const htmlTarget = useHtmlTarget()
  return <Html {...props} portal={htmlTarget} wrapperClass="map-html" />
}
