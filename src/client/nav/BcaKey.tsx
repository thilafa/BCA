import type { ReadQueueStatus } from '@shared/protocol'
import { useReadQueueLine } from '../components/useReadQueueLine'
import { keyWithReadQueue } from './nav'
import './nav.css'

export type KeyLight = 'ok' | 'attention' | 'down'

/**
 * the BCA key at the start of every view's top strip: the menu icon, the wordmark and the status dot (spec §6).
 * `light` is the shell's sum of BCA's state; the key adds the read queue's part itself (`readQueue`, the queue as the PC
 * sent it), re-reading its line every second while one shows, so only the key re-renders for it: a notice turns a green
 * dot amber, and while a read is in progress the dot blinks slowly in its colour and the key says `Reading 1 of 3`
 * (owner ruling 2026-12-07)
 */
export function BcaKey({ light, onOpen, readQueue }: { light: KeyLight; onOpen: () => void; readQueue?: ReadQueueStatus | null }): React.JSX.Element {
  const key = keyWithReadQueue(light, useReadQueueLine(readQueue))
  return (
    <button
      type="button"
      className="bca-key"
      aria-label="Open the BCA menu"
      aria-description={key.reading ?? undefined}
      title={key.reading ?? undefined}
      style={{ width: 96, height: 44 }}
      onClick={onOpen}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
        <path d="M4 7h16M4 12h16M4 17h16" />
      </svg>
      <span className="bca-key-word">BCA</span>
      <span className={`bca-key-dot ${key.light}${key.reading ? ' reading' : ''}`} />
    </button>
  )
}
