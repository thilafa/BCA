import { Html } from '@react-three/drei'
import type { ComponentProps } from 'react'
import { useHtmlTarget } from './htmlTarget'

export type HoldHtmlProps = Omit<ComponentProps<typeof Html>, 'portal' | 'wrapperClass' | 'pointerEvents'>

/**
 * drei `Html` pinned to the canvas wrapper (see htmlTarget), whose wrapper divs never take the
 * pointer. drei applies its `pointerEvents` prop only in `transform` mode, so without
 * `.hold-html { pointer-events: none }` (inherited by both wrapper divs) a badge, ruler label, EXIT
 * or the OFF-GRID label would swallow the click or drag meant for the box under it.
 */
export function HoldHtml(props: HoldHtmlProps): React.JSX.Element {
  const htmlTarget = useHtmlTarget()
  return <Html {...props} portal={htmlTarget} wrapperClass="hold-html" />
}
