import { useFullscreen } from './fullscreen'
import { useLabelPopover } from './LabelPopover'

/** Icon-only full-screen toggle for tablet browsers; nothing where full screen is unavailable. */
export function FullscreenButton(): React.JSX.Element | null {
  const { available, active, toggle } = useFullscreen()
  const label = active ? 'EXIT FULL SCREEN' : 'FULL SCREEN'
  const { root, setOpen, popover } = useLabelPopover(label)
  if (!available) return null
  return (
    <span ref={root} className="elevator-wrap">
      <button
        type="button"
        className="fullscreen-btn touch-target"
        aria-label={label}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onClick={() => {
          setOpen(true)
          toggle()
        }}
      >
        ⛶
      </button>
      {popover}
    </span>
  )
}
