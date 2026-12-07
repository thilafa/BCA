import { Fragment, useRef, useState } from 'react'
import type { ControlId } from '@shared/telemetry'
import { Icon, type IconName } from './icons'
import { classes, isPressKey, useControl, useFlash, usePressMotion } from './useControl'

export type RoundFace = 'neutral' | 'green' | 'yellow'

/** How long the request ring and the cyan flash show (prototype `.sent`). */
const SENT_MS = 900
/** How long the ping's sonar rings show (prototype `fire`). */
const FIRE_MS = 1300
/** A ping held this long is a hold (sends `holdMs`, the strong sonar); shorter is a tap. The prototype's `strong`. */
export const PING_HOLD_MIN_MS = 700
/** The longest hold a ping sends (§6.4). */
export const PING_HOLD_MAX_MS = 2000

/**
 * A raised round button sending its control's request. Only the round face is the `<button>`; the label is text
 * beside it, as the prototype's request buttons (`.req .btn`, neutral) and radar scope (`.radar .scope`, muted green,
 * with its two sonar rings). The yellow face is the prototype's Flight ready start button (`.start`): 65 px in the
 * keys row, where its label sits on the face itself, one word per line. Pressable when main allows it (else disabled,
 * same look, D5); it sinks while held, and rings once main accepts the press; while main holds it pending it pulses
 * amber and ignores presses (R27). The green face is the ping: a tap, or a
 * hold that charges and sends its length.
 */
export function RoundButton({ id, label, icon, face = 'neutral' }: { id: ControlId; label: string; icon?: IconName; face?: RoundFace }): React.JSX.Element {
  if (face === 'green') return <PingButton label={label} icon={icon} />
  return <RequestButton id={id} label={label} icon={icon} yellow={face === 'yellow'} />
}

function RequestButton({ id, label, icon, yellow }: { id: ControlId; label: string; icon?: IconName; yellow: boolean }): React.JSX.Element {
  const control = useControl(id)
  const motion = usePressMotion(control.enabled && !control.pending)
  const [sent, showSent] = useFlash(SENT_MS)
  const press = async (): Promise<void> => {
    if (await control.press()) showSent('sent')
  }
  if (yellow) {
    return (
      <button type="button" className={classes('start', control.pending && 'pend', motion.down && 'down', sent)} aria-label={label} disabled={!control.enabled} onClick={() => void press()} {...motion.handlers}>
        <span>
          {label.split(' ').map((word, i) => (
            <Fragment key={i}>
              {i > 0 && <br />}
              {word}
            </Fragment>
          ))}
        </span>
      </button>
    )
  }
  return (
    <div className={classes('req', control.pending && 'pend', sent)}>
      <button type="button" className={classes('btn', motion.down && 'down')} aria-label={label} disabled={!control.enabled} onClick={() => void press()} {...motion.handlers}>
        {icon !== undefined && <Icon name={icon} />}
      </button>
      <span>{label}</span>
    </div>
  )
}

/**
 * PING: pressed, it sinks and charges; on release a hold of PING_HOLD_MIN_MS or more sends its length (capped at
 * 2 s) and fires the strong sonar, a shorter press (or the keyboard) is a tap without a hold time. A keyboard press
 * sinks it while the key is down, without charging.
 */
function PingButton({ label, icon }: { label: string; icon?: IconName }): React.JSX.Element {
  const control = useControl('ping')
  const [down, setDown] = useState(false)
  const [keyDown, setKeyDown] = useState(false)
  const [fire, showFire] = useFlash(FIRE_MS)
  const since = useRef<number | null>(null)
  // set on release, read by the click that follows (a touch leaves the button between the two)
  const held = useRef(0)
  const release = (): void => {
    if (since.current !== null) held.current = Date.now() - since.current
    since.current = null
    setDown(false)
  }
  const leave = (): void => {
    since.current = null
    setDown(false)
  }
  const click = async (): Promise<void> => {
    const ms = held.current
    held.current = 0
    const hold = ms >= PING_HOLD_MIN_MS ? Math.min(PING_HOLD_MAX_MS, ms) : undefined
    if (await control.press(undefined, hold)) showFire(hold === undefined ? 'fire' : 'fire strong')
  }
  const charging = down && control.enabled && !control.pending
  const sunk = keyDown && control.enabled && !control.pending
  return (
    <div className="radar">
      <button
        type="button"
        className={classes('scope', control.pending && 'pend', charging ? 'down charging' : sunk && 'down', fire)}
        aria-label={label}
        disabled={!control.enabled}
        onPointerDown={() => {
          if (!control.enabled || control.pending) return
          since.current = Date.now()
          setDown(true)
        }}
        onPointerUp={release}
        onPointerLeave={leave}
        onPointerCancel={leave}
        onClick={() => void click()}
        onKeyDown={(e) => {
          if (isPressKey(e.key)) setKeyDown(true)
        }}
        onKeyUp={(e) => {
          if (isPressKey(e.key)) setKeyDown(false)
        }}
        onBlur={() => setKeyDown(false)}
      >
        {icon !== undefined && <Icon name={icon} />}
        <i />
        <i />
      </button>
      <span>{label}</span>
    </div>
  )
}
