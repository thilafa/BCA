import type { CSSProperties, ReactNode } from 'react'
import './nav.css'

export interface ViewStripProps {
  /** the BCA key, drawn first; absent where no shell is around (the flight preview page) */
  navKey?: ReactNode
  /** the dim MODULE › VIEW label after the key (viewLabel) */
  label: string
  /** the view's own strip contents, after a hairline divider */
  children?: ReactNode
  /** the row's style: the HUD lines its side margins up with its scaled panels */
  style?: CSSProperties
  /** extra class on the strip box (the HUD's `.strip` carries its own type) */
  stripClassName?: string
}

/**
 * A view's top strip (spec §6): the BCA key, then a panel with the dim `MODULE › VIEW` label and, after a divider,
 * whatever the view puts there. The only navigation drawn on a view.
 */
export function ViewStrip({ navKey, label, children, style, stripClassName }: ViewStripProps): React.JSX.Element {
  return (
    <div className="view-strip-row" style={style}>
      {navKey}
      <div className={stripClassName ? `view-strip ${stripClassName}` : 'view-strip'}>
        <span className="view-strip-label" data-testid="view-label">
          {label}
        </span>
        {children !== undefined && (
          <>
            <span className="view-strip-sep" aria-hidden="true" />
            {children}
          </>
        )}
      </div>
    </div>
  )
}
