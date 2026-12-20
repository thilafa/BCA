import { useEffect, useRef, useState } from 'react'
import { keyStates, masterMode } from '@core/flight/hudModel'
import { quantumNeedsNav } from '@core/flight/mfdModel'
import type { KeyId, LogFlightState, ShipFrame } from '@shared/telemetry'
import { classes, isPressKey, useControl, useFlash, usePressMotion } from '../flight/useControl'

/**
 * The MFD's console (owner's Role MFD v2): POWER toggles on the bus and FLIGHT READY, SHIP toggles, the gear lever
 * with its lamps, the NAV/SCM rotary, and EJECT / EXIT under covers. Every control sends through `useControl`, so it
 * sends only on the user's own gesture, never twice, and EJECT / EXIT only from the PC.
 */
export function Console({ ship, log, kind }: { ship: ShipFrame | null; log: LogFlightState; kind: 't' | 'p' }): React.JSX.Element {
  const k = keyStates(ship)
  return (
    <div className={`m-con m-${kind}`} aria-label="BCA console" role="group">
      <section className="m-pn m-pwr">
        <h3>POWER</h3>
        <div className="m-tgrow">
          <Toggle id="all" name="ALL" up="ON" dn="OFF" state={k.all} />
          <Toggle id="shld" name="SHLD" up="ON" dn="OFF" state={k.shld} />
          <Toggle id="thr" name="THR" up="ON" dn="OFF" state={k.thr} />
          <Toggle id="wpn" name="WPN" up="ON" dn="OFF" state={k.wpn} />
          <div className="m-strt">
            <FlightReady />
          </div>
          <i className="m-busline" />
        </div>
      </section>
      <section className="m-pn">
        <h3>SHIP</h3>
        <div className="m-tgrow">
          <Toggle id="doors" name="DOORS" up="OPEN" dn="CLOSED" state={k.doors} />
          <Toggle id="locks" name="LOCKS" up="LOCKED" dn="OPEN" state={k.locks} />
          <Toggle id="lights" name="LIGHTS" up="ON" dn="OFF" state={k.lights} />
          <Toggle id="vtol" name="VTOL" up="ON" dn="OFF" state={k.vtol} />
        </div>
      </section>
      <section className="m-pn m-gmp">
        <h3>GEAR · MODE</h3>
        <div className="m-gmg">
          <div className="m-gcell m-lev">
            <GearLever gear={ship?.gear ?? null} kind={kind} />
          </div>
          <div className="m-gcell">
            <div className="m-glamps">
              <div className={classes('m-lmp', 'm-tr', (ship?.gear === 'deploying' || ship?.gear === 'retracting') && 'm-r')}>IN TRANSIT</div>
              {['NOSE', 'LEFT', 'RIGHT'].map((n) => (
                <div key={n} className={classes('m-lmp', ship?.gear === 'deployed' && 'm-g')}>
                  {n}
                </div>
              ))}
            </div>
          </div>
          <div className="m-gcell">
            <ModeRotary mode={masterMode(ship)} needsNav={quantumNeedsNav(ship, log)} />
          </div>
        </div>
      </section>
      <section className="m-pn">
        <h3>GUARDED</h3>
        <div className="m-grdrow">
          <Guarded id="eject" label="EJECT" />
          <Guarded id="exit" label="EXIT" />
        </div>
      </section>
    </div>
  )
}

/** a swipe this far (px on screen) sets the side it goes to; shorter is a tap */
const SWIPE = 12

/**
 * A toggle: a tap flips it, a swipe up or down sets that side. Drawn at the side the game reports; while its action
 * is pending it shows the side asked for and its LED blinks amber. Unknown (null): it never guesses, a press only
 * wiggles it.
 */
export function Toggle({ id, name, up, dn, state }: { id: KeyId; name: string; up: string; dn: string; state: boolean | null }): React.JSX.Element {
  const control = useControl(id)
  const [asked, setAsked] = useState<boolean | null>(null)
  const [wig, showWig] = useFlash(220)
  const y0 = useRef<number | null>(null)
  useEffect(() => {
    if (!control.pending) setAsked(null)
  }, [control.pending])
  const shown = control.pending && asked !== null ? asked : state
  const send = (want: boolean): void => {
    if (state === null || want === state || !control.enabled || control.pending) {
      showWig('m-wig')
      return
    }
    setAsked(want)
    void control.press(want ? 'on' : 'off').then((ok) => {
      if (!ok) setAsked(null)
    })
  }
  return (
    <button
      type="button"
      className={classes('m-tg', wig)}
      data-tg={id}
      data-p={shown === null ? undefined : shown ? 'up' : 'dn'}
      aria-label={name}
      aria-pressed={state ?? undefined}
      onPointerDown={(e) => {
        y0.current = e.clientY
      }}
      onPointerUp={(e) => {
        if (y0.current === null) return
        const dy = e.clientY - y0.current
        y0.current = null
        send(Math.abs(dy) > SWIPE ? dy < 0 : !state)
      }}
      onPointerCancel={() => {
        y0.current = null
      }}
      onKeyDown={(e) => {
        if (isPressKey(e.key) && !e.repeat) {
          e.preventDefault()
          send(!state)
        }
      }}
    >
      <span className="m-nm">
        <i className={classes('m-led', control.pending ? 'm-pend' : state && 'm-on')} />
        {name}
      </span>
      <span className={classes('m-pos', shown === true && 'm-act')}>{up}</span>
      <span className="m-sw">
        <span className="m-nut" />
        <span className="m-bat">
          <span className="m-tip" />
        </span>
      </span>
      <span className={classes('m-pos', shown === false && 'm-act')}>{dn}</span>
    </button>
  )
}

function FlightReady(): React.JSX.Element {
  const control = useControl('fltready')
  const motion = usePressMotion(control.enabled)
  const [sent, showSent] = useFlash(900)
  return (
    <button
      type="button"
      className={classes('m-start', motion.down && 'm-down', sent)}
      aria-label="Flight ready"
      disabled={!control.enabled}
      onClick={() => void control.press().then((ok) => ok && showSent('m-sent'))}
      {...motion.handlers}
    >
      FLIGHT
      <br />
      READY
    </button>
  )
}

/**
 * The gear lever: drag or flick it between UP and DOWN; released past halfway (or flicked) it sends that side. It
 * rests where the game reports the gear (in transit: the side it is going to). Arrow keys, Enter and Space move it too.
 */
export function GearLever({ gear, kind }: { gear: ShipFrame['gear']; kind: 't' | 'p' }): React.JSX.Element {
  const control = useControl('gear')
  const down = gear === null ? null : gear === 'deployed' || gear === 'deploying'
  const [drag, setDrag] = useState<{ y0: number; t0: number; h: number; t: number; last: [number, number][] } | null>(null)
  const travel = useRef<HTMLDivElement | null>(null)
  const restT = down ? 1 : 0
  const t = drag ? drag.t : restT
  const knob = kind === 'p' ? 34 : 30
  const ends = 18 + knob + 4
  const send = (wantDown: boolean): void => {
    if (down === null || wantDown === down || !control.enabled || control.pending) return
    void control.press(wantDown ? 'on' : 'off')
  }
  return (
    <div
      ref={travel}
      className={classes('m-lever', drag && 'm-drag', control.pending && 'm-pend')}
      tabIndex={0}
      role="slider"
      aria-label="Landing gear lever"
      aria-valuemin={0}
      aria-valuemax={1}
      aria-valuenow={down ? 1 : 0}
      aria-valuetext={down === null ? 'UNKNOWN' : down ? 'DOWN' : 'UP'}
      data-gear={down === null ? 'na' : down ? 'down' : 'up'}
      onPointerDown={(e) => {
        const el = travel.current
        if (!el) return
        el.setPointerCapture?.(e.pointerId)
        const r = el.getBoundingClientRect()
        const scale = el.offsetHeight > 0 ? r.height / el.offsetHeight : 1
        setDrag({ y0: e.clientY, t0: restT, h: Math.max(1, (el.offsetHeight - 2 * ends) * scale), t: restT, last: [[e.clientY, performance.now()]] })
      }}
      onPointerMove={(e) => {
        if (!drag) return
        const last = [...drag.last, [e.clientY, performance.now()] as [number, number]].slice(-5)
        setDrag({ ...drag, t: Math.min(1.06, Math.max(-0.06, drag.t0 + (e.clientY - drag.y0) / drag.h)), last })
      }}
      onPointerUp={() => {
        if (!drag) return
        const d = drag
        setDrag(null)
        if (Math.abs(d.t - d.t0) <= 0.04) return
        const [a, b] = [d.last[0], d.last[d.last.length - 1]]
        const v = (b[0] - a[0]) / Math.max(1, b[1] - a[1])
        send(Math.abs(v) > 0.6 ? v > 0 : d.t > 0.5)
      }}
      onPointerCancel={() => setDrag(null)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || isPressKey(e.key)) {
          e.preventDefault()
          if (e.repeat) return
          send(e.key === 'ArrowDown' ? true : e.key === 'ArrowUp' ? false : !down)
        }
      }}
    >
      <span className="m-gate" />
      <span className={classes('m-det', 'm-up', down === false && 'm-act')}>UP</span>
      <span className={classes('m-det', 'm-dn', down === true && 'm-act')}>DOWN</span>
      <span className="m-arm" style={{ top: `calc(${ends}px + (100% - ${2 * ends}px) * ${Math.round(t * 1000) / 1000})` }}>
        <span className="m-shaft" />
        <span className="m-knob" />
      </span>
    </div>
  )
}

/** NAV / SCM: a tap turns it to the other side, a swipe left or right sets NAV or SCM. Unknown mode: a tap does nothing. */
export function ModeRotary({ mode, needsNav }: { mode: 'nav' | 'scm' | null; needsNav: boolean }): React.JSX.Element {
  const control = useControl('mode')
  const [asked, setAsked] = useState<'nav' | 'scm' | null>(null)
  const x0 = useRef<number | null>(null)
  useEffect(() => {
    if (!control.pending) setAsked(null)
  }, [control.pending])
  const shown = control.pending && asked ? asked : mode
  const send = (want: 'nav' | 'scm' | null): void => {
    if (want === null || want === mode || !control.enabled || control.pending) return
    setAsked(want)
    void control.press(want).then((ok) => {
      if (!ok) setAsked(null)
    })
  }
  const other = mode === null ? null : mode === 'nav' ? 'scm' : 'nav'
  return (
    <button
      type="button"
      className={classes('m-rot', (control.pending || needsNav) && 'm-pend', needsNav && 'm-needs-nav')}
      data-m={shown ?? undefined}
      aria-label={`Master mode${mode ? `, ${mode.toUpperCase()}` : ''}${needsNav ? ', quantum needs NAV' : ''}`}
      onPointerDown={(e) => {
        x0.current = e.clientX
      }}
      onPointerUp={(e) => {
        if (x0.current === null) return
        const dx = e.clientX - x0.current
        x0.current = null
        send(Math.abs(dx) > SWIPE ? (dx < 0 ? 'nav' : 'scm') : other)
      }}
      onPointerCancel={() => {
        x0.current = null
      }}
      onKeyDown={(e) => {
        if (isPressKey(e.key) && !e.repeat) {
          e.preventDefault()
          send(other)
        }
      }}
    >
      <span className="m-labs">
        <span className={classes('m-lab', 'm-nav', shown === 'nav' && 'm-act')}>
          <i className={classes('m-led', mode === 'nav' && 'm-on m-cy')} />
          NAV
        </span>
        <span className={classes('m-lab', 'm-scm', shown === 'scm' && 'm-act')}>
          SCM
          <i className={classes('m-led', mode === 'scm' && 'm-on')} />
        </span>
      </span>
      <span className="m-dial" />
    </button>
  )
}

/** the cover's angle when open, and past which a released drag swings it open */
export const COVER_OPEN = 112
const COVER_HALF = 56
/** an open cover closes itself after this long without use */
export const COVER_CLOSE_MS = 5000

/**
 * EJECT or EXIT under a hinged cover: drag the cover up past halfway and it swings open (a tap only wobbles it), and
 * 5 s without use closes it. Only with the cover open is the key under it pressable, and only where main allows it
 * (this PC). A press sends once.
 */
export function Guarded({ id, label }: { id: 'eject' | 'exit'; label: string }): React.JSX.Element {
  const control = useControl(id)
  const [angle, setAngle] = useState(0)
  const [anim, setAnim] = useState<'' | 'm-anim' | 'm-close'>('')
  const [wob, showWob] = useFlash(340)
  const [sent, showSent] = useFlash(900)
  const drag = useRef<{ y0: number; a0: number; h: number; moved: boolean } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const open = angle >= COVER_OPEN - 1
  const motion = usePressMotion(open && control.enabled)
  const settle = (to: number): void => {
    setAnim(to > 0 ? 'm-anim' : 'm-close')
    setAngle(to)
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = to > 0 ? setTimeout(() => settle(0), COVER_CLOSE_MS) : null
  }
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current)
    },
    []
  )
  const style = { ['--a' as string]: String(angle) }
  return (
    <div className="m-gslot" data-gs={id} style={style}>
      <span className="m-gwell" />
      <button
        type="button"
        className={classes('m-gkey', motion.down && 'm-down', sent)}
        tabIndex={open ? 0 : -1}
        disabled={!open || !control.enabled}
        onClick={() => {
          if (!open) return
          void control.press().then((ok) => ok && showSent('m-sent'))
          // a press keeps the cover up for another 5 s
          settle(COVER_OPEN)
        }}
        {...motion.handlers}
      >
        {label}
      </button>
      <span className="m-lidsh" />
      <div
        className={classes('m-cover', anim, wob)}
        style={style}
        tabIndex={0}
        role="button"
        data-cov={id}
        aria-label={`${label} cover, ${open ? 'open' : 'closed'}`}
        aria-expanded={open}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId)
          setAnim('')
          drag.current = { y0: e.clientY, a0: angle, h: e.currentTarget.getBoundingClientRect().height || 70, moved: false }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d) return
          const dy = d.y0 - e.clientY
          if (Math.abs(dy) > 4) d.moved = true
          setAngle(Math.min(122, Math.max(0, d.a0 + (dy / d.h) * 140)))
        }}
        onPointerUp={() => {
          const d = drag.current
          drag.current = null
          if (!d) return
          if (!d.moved && angle < 5) {
            showWob('m-wob')
            return
          }
          settle(angle > COVER_HALF ? COVER_OPEN : 0)
        }}
        onPointerCancel={() => {
          drag.current = null
          settle(angle > COVER_HALF ? COVER_OPEN : 0)
        }}
        onKeyDown={(e) => {
          if (isPressKey(e.key) && !e.repeat) {
            e.preventDefault()
            settle(open ? 0 : COVER_OPEN)
          }
        }}
      >
        <span className="m-lid">
          <span className="m-plate">{label}</span>
          <span className="m-lip" />
        </span>
        <span className="m-und" />
      </div>
      <div className="m-hinge">
        <i className="m-brk m-a" />
        <i className="m-bar2" />
        <i className="m-brk m-b" />
      </div>
    </div>
  )
}
