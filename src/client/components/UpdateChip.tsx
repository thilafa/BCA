import type { UpdateStatus } from '@shared/protocol'
import { useLabelPopover } from './LabelPopover'

/** The chip text and its popover for the states worth showing; null for disabled, checking and up to date. */
export function describeUpdate(u: UpdateStatus): { text: string; label: string; tone: 'ok' | 'amber' | 'plain' } | null {
  const version = u.version ? ` ${u.version}` : ''
  switch (u.state) {
    case 'downloading':
      return { text: `UPDATE${version} DOWNLOADING`, label: 'DOWNLOADING IN THE BACKGROUND — IT INSTALLS WHEN BCA QUITS', tone: 'plain' }
    case 'ready':
      return { text: 'UPDATE READY', label: `UPDATE${version} IS READY — RESTART BCA ON THE PC TO APPLY IT`, tone: 'ok' }
    case 'unavailable':
      return { text: u.error ?? 'UPDATES UNAVAILABLE', label: 'COULD NOT CHECK FOR UPDATES (OFFLINE OR A GITHUB ERROR) — BCA WORKS NORMALLY', tone: 'amber' }
    default:
      return null
  }
}

/** The state in words for a settings line: the chip's own text where it has one, else plain words for the quiet states. */
export function updateStateWords(u: UpdateStatus): string {
  const chip = describeUpdate(u)
  if (chip) return chip.text
  return u.state === 'disabled' ? 'NO UPDATE CHANNEL' : u.state === 'checking' ? 'CHECKING FOR UPDATES' : 'UP TO DATE'
}

/** A downloaded update as a status chip (the BCA menu) with a label popover (hover, or tap); nothing for the other states. */
export function UpdateChip({ update }: { update: UpdateStatus }): React.JSX.Element | null {
  // only a downloaded update waiting for a restart asks something of the owner; downloading and unavailable are
  // passive and SETTINGS › ABOUT says them (updateStateWords), so the top band keeps its room (Polish 5 fix round 1)
  const d = update.state === 'ready' ? describeUpdate(update) : null
  const { root, setOpen, popover } = useLabelPopover<HTMLButtonElement>(d?.label ?? '')
  if (!d) return null
  return (
    // a button (a tap or a key opens the label), drawn as the chip it always was
    <button
      type="button"
      ref={root}
      className={`chip chip-update ${d.tone === 'plain' ? '' : d.tone}`}
      title={d.text}
      data-testid="update-chip"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onClick={() => setOpen(true)}
    >
      <span className="ellipsis">{d.text}</span>
      {popover}
    </button>
  )
}
