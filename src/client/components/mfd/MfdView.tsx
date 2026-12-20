import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { engageReady, keyStates, masterMode } from '@core/flight/hudModel'
import { footCells } from '@core/flight/footModel'
import {
  cautionFor,
  EMOTE_GROUPS,
  PAGE_NAMES,
  quantumNeedsNav,
  R_SLOTS,
  rightKeys,
  ROLE_NAMES,
  ROLE_PAGES,
  roleOnContext,
  MFD_ROLES,
  type MfdRole,
  type MfdView,
  type RAction,
  type RSlot
} from '@core/flight/mfdModel'
import { initialLogFlight } from '@core/log/flightLog'
import { KEY_IDS, type ControlId, type EmoteId, type FlightContext, type HudFrame } from '@shared/telemetry'
import { useBca } from '../../BcaProvider'
import {
  PHONE_VIEW_KEY,
  readPhoneView,
  readRole,
  readShipRole,
  readTabletView,
  TABLET_VIEW_KEY,
  usePref,
  writePhoneView,
  writeRole,
  writeShipRole,
  writeTabletView
} from '../../flight/mfdPrefs'
import { useStripInfo } from '../../flight/useStripInfo'
import { useTelemetrySelector } from '../../flight/useTelemetry'
import { classes, useControl, usePressMotion, type ControlPress } from '../flight/useControl'
import { Console } from './Console'
import { driveState, FOOT_LABELS, PAGES, WARNINGS, type PageData } from './pages'
import './mfd.css'

const NO_LOG = initialLogFlight()
type LitWarning = { id: string; label: string; level: 'minor' | 'major' }
/** the screen's design sizes (the mockup's): a landscape tablet and a portrait phone */
export const TABLET = { w: 1280, h: 800 }
export const PHONE = { w: 390, h: 844 }
/** the BLANK scan between pages */
const BLANK_MS = 90
/** a newly lit warning cell flashes this long */
const FLASH_MS = 2200

const reducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** Fits the fixed-size screen in its box, centred; reports whether the box is portrait (a phone). */
function useFit(): { box: React.RefObject<HTMLDivElement | null>; portrait: boolean; scale: number; size: { w: number; h: number } | null } {
  const box = useRef<HTMLDivElement | null>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = (): void => setSize({ w: el.clientWidth, h: el.clientHeight })
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const portrait = size !== null && size.h > size.w
  const d = portrait ? PHONE : TABLET
  const scale = size && size.w > 0 && size.h > 0 ? Math.min(size.w / d.w, size.h / d.h) : 1
  return { box, portrait, scale, size }
}

export interface MfdLayoutProps {
  /** the BCA key, first in the shell */
  navKey?: ReactNode
  /** the context shown (automatic from the frames, or pinned): leaving the seat shows ON FOOT */
  context: FlightContext
}

/**
 * The FLIGHT tab's MFD layout (spec 2026-12-20, the owner's Role MFD v2): the shell (BCA key, NEXT STOP, ROLE and
 * VIEW tabs; a role is this device's choice and pins nothing), then the MFD with its bezel keys and, where the view has one, the console. Drawn at the mockup's
 * design size and scaled to the screen. Every key press goes through `useControl`, as on the panels.
 */
export function MfdLayout({ navKey, context }: MfdLayoutProps): React.JSX.Element {
  const fit = useFit()
  const tabletView = usePref(TABLET_VIEW_KEY, readTabletView)
  const phoneView = usePref(PHONE_VIEW_KEY, readPhoneView)
  const view: MfdView = fit.portrait ? (phoneView === 'console' ? 'phone-console' : 'phone-mfd') : tabletView === 'mfd' ? 'tablet-b' : 'tablet-a'
  const [role, setRoleState] = useState<MfdRole>(() => (context === 'foot' ? 'foot' : readRole()))
  const lastShip = useRef<MfdRole | null>(readShipRole())
  const prevContext = useRef(context)
  const [pages, setPages] = useState<Record<MfdRole, number>>({ pilot: 0, systems: 0, combat: 0, foot: 0 })
  const [blank, setBlank] = useState(false)
  const [dim, setDim] = useState(false)
  const [openGroup, setOpenGroup] = useState<number | null>(null)
  const [sentEmote, setSentEmote] = useState<EmoteId | null>(null)
  const blankTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const transition = (fn: () => void): void => {
    if (reducedMotion()) {
      fn()
      return
    }
    if (blankTimer.current !== null) clearTimeout(blankTimer.current)
    setBlank(true)
    blankTimer.current = setTimeout(() => {
      blankTimer.current = null
      fn()
      setBlank(false)
    }, BLANK_MS)
  }
  useEffect(
    () => () => {
      if (blankTimer.current !== null) clearTimeout(blankTimer.current)
    },
    []
  )
  const chooseRole = (r: MfdRole, save: boolean): void => {
    setOpenGroup(null)
    if (save) writeRole(r)
    if (r !== 'foot') {
      lastShip.current = r
      if (save) writeShipRole(r)
    }
    if (r !== role) transition(() => setRoleState(r))
  }
  // leaving the seat shows ON FOOT; sitting down returns to the last ship role (not saved: the device's choice stays)
  useEffect(() => {
    if (prevContext.current === context) return
    prevContext.current = context
    chooseRole(roleOnContext(context, lastShip.current), false)
  }, [context])

  const { flight } = useBca()
  const log = flight?.log ?? NO_LOG
  const frame = useTelemetrySelector((f: HudFrame | null) => f)
  const ship = frame?.ship ?? null
  const actor = frame?.actor ?? null

  // master caution: the lit warnings of the role's kind; acknowledged until another lights
  const lit: LitWarning[] =
    role === 'foot'
      ? (() => {
          const cells = footCells(actor, log)
          return FOOT_LABELS.filter(([id]) => cells[id] === 'minor' || cells[id] === 'major').map(([id, , label]) => ({ id: `f_${id}`, label, level: cells[id] as 'minor' | 'major' }))
        })()
      : WARNINGS.flatMap(([id, label]): LitWarning[] => {
          const s = ship?.warnings?.[id]
          if (s === 'minor' || s === 'minorFlashing') return [{ id, label, level: 'minor' as const }]
          if (s === 'major' || s === 'majorFlashing') return [{ id, label, level: 'major' as const }]
          return []
        })
  const [acked, setAcked] = useState<string | null>(null)
  const caution = cautionFor(lit, acked)
  const litKey = lit.map((w) => w.id).join(',')
  const [flashing, setFlashing] = useState<ReadonlySet<string>>(new Set())
  const seen = useRef<Set<string> | null>(null)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flash = (ids: string[]): void => {
    if (ids.length === 0) return
    setFlashing(new Set(ids))
    if (flashTimer.current !== null) clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => setFlashing(new Set()), FLASH_MS)
  }
  useEffect(() => {
    const now = new Set(litKey ? litKey.split(',') : [])
    // the warnings lit when the tab opens do not flash (the panels' `booted`)
    if (seen.current !== null) flash([...now].filter((id) => !seen.current!.has(id)))
    seen.current = now
  }, [litKey])
  useEffect(
    () => () => {
      if (flashTimer.current !== null) clearTimeout(flashTimer.current)
    },
    []
  )

  const pageIx = pages[role]
  const page = ROLE_PAGES[role][pageIx]
  const goPage = (i: number): void => {
    setOpenGroup(null)
    if (i === pageIx) return
    transition(() => setPages((p) => ({ ...p, [role]: i })))
  }
  const cautionPress = (): void => {
    if (!caution) return
    if (pageIx !== 4) {
      goPage(4)
      flash(lit.map((w) => w.id))
    } else setAcked(caution.key)
  }

  const data: PageData = { ship, actor, log, speeds: flight?.speeds ?? null, flashing, openGroup, sentEmote }
  const keys = rightKeys(page, view, page === 'emotes' ? openGroup : null)
  const onAck = (): void => {
    if (caution) setAcked(caution.key)
  }
  const onGroup = (g: number): void => setOpenGroup(g)
  const onEmoteSent = (id: EmoteId): void => {
    setSentEmote(id)
    setTimeout(() => {
      setSentEmote(null)
      setOpenGroup(null)
    }, 700)
  }

  const slots = useRightSlots({ keys, ship, caution: caution?.label ?? null, needsNav: quantumNeedsNav(ship, log), openGroup, sentEmote, onAck, onGroup, onEmoteSent })
  const phone = fit.portrait
  const design = phone ? PHONE : TABLET
  const x = fit.size ? Math.max(0, (fit.size.w - design.w * fit.scale) / 2) : 0
  const mfdLay = phone ? 'p' : view === 'tablet-a' ? 'n' : 'w'
  return (
    <div className="mfd-layout" ref={fit.box} data-view={view} data-role={role} data-page={page}>
      <div
        className={classes('m-screen', phone ? 'm-ph' : 'm-tab', view === 'phone-console' && 'm-con-only', reducedMotion() && 'm-rm')}
        style={{ width: design.w, height: design.h, transform: `translate(${x}px, 0) scale(${fit.scale})` }}
      >
        <Shell
          navKey={navKey}
          phone={phone}
          view={view}
          role={role}
          onRole={(r) => chooseRole(r, true)}
          onView={(v) => {
            if (v === 'tablet-a' || v === 'tablet-b') writeTabletView(v === 'tablet-a' ? 'mfd+console' : 'mfd')
            else writePhoneView(v === 'phone-console' ? 'console' : 'mfd')
          }}
        />
        <div className="m-area">
          {view !== 'phone-console' && (
            <div className={classes('m-mfd', phone ? 'm-p' : `m-t m-${mfdLay}`, dim && 'm-dim')} data-testid="mfd">
              <div className="m-mtop">
                <span className="m-engrave">BCA · MFD</span>
                <span className="m-grow" />
                <FixedKey cls="m-caut" label="MASTER CAUTION" lamp="" testId="mfd-caution" extra={classes(caution && `m-${caution.level}`, caution && 'm-blink')} onPress={cautionPress} inert={!caution}>
                  MASTER <br />
                  CAUTION
                </FixedKey>
                <FixedKey cls="m-dimk" label="DIM" lamp={dim ? 'amber' : ''} testId="mfd-dim" onPress={() => setDim((v) => !v)}>
                  DIM
                </FixedKey>
                <span className="m-screw" />
              </div>
              <LeftKeys role={role} pageIx={pageIx} phone={phone} onPage={goPage} />
              <div className={classes('m-glass', `m-L-${mfdLay}`, blank && 'm-blanking')}>
                <div className="m-lane m-l">
                  {ROLE_PAGES[role].map((p, i) => (
                    <div key={i} className={classes('m-sl', i === pageIx && 'm-cur')}>
                      <span>
                        <b>{PAGE_NAMES[p]}</b>
                      </span>
                    </div>
                  ))}
                </div>
                <RightLabels slots={slots} />
                <div className="m-mid">
                  <Head role={role} page={PAGE_NAMES[page]} caution={caution} mode={role === 'foot' ? null : masterMode(ship)} qt={ship?.quantum?.state === 'traveling'} />
                  <div className="m-pg" data-pid={page}>
                    <div className="m-dom">{PAGES[page].dom(data)}</div>
                    <div className="m-reads">{PAGES[page].reads(data)}</div>
                  </div>
                </div>
                <div className="m-tex" />
                <div className="m-night" />
                <div className="m-fx-blank">
                  <i />
                </div>
              </div>
              <RightKeys slots={slots} phone={phone} />
            </div>
          )}
          {(view === 'tablet-a' || view === 'phone-console') && <Console ship={ship} log={log} kind={phone ? 'p' : 't'} />}
        </div>
      </div>
    </div>
  )
}

function Shell({ navKey, phone, view, role, onRole, onView }: { navKey?: ReactNode; phone: boolean; view: MfdView; role: MfdRole; onRole: (r: MfdRole) => void; onView: (v: MfdView) => void }): React.JSX.Element {
  const { nextName, ship, state } = useStripInfo()
  const tab = (key: string, selected: boolean, label: string, onClick: () => void): React.JSX.Element => (
    <button key={key} type="button" className="m-tabb" role="tab" aria-selected={selected} onClick={onClick}>
      <i className="m-ld" />
      {label}
    </button>
  )
  const roles = (
    <div className="m-selr m-role">
      <label>ROLE</label>
      <div className="m-tabs" role="tablist" aria-label="Role of this device">
        {MFD_ROLES.map((r) => tab(r, r === role, ROLE_NAMES[r], () => onRole(r)))}
      </div>
    </div>
  )
  const views = (
    <div className="m-selr m-view">
      <label>VIEW</label>
      <div className="m-tabs" role="tablist" aria-label={phone ? 'What this phone shows' : 'Layout of this tablet'}>
        {phone
          ? [tab('pm', view === 'phone-mfd', 'MFD', () => onView('phone-mfd')), tab('pc', view === 'phone-console', 'CONSOLE', () => onView('phone-console'))]
          : [tab('ta', view === 'tablet-a', 'MFD + CONSOLE', () => onView('tablet-a')), tab('tb', view === 'tablet-b', 'MFD', () => onView('tablet-b'))]}
      </div>
    </div>
  )
  const nstop = (
    <div className="m-nstop">
      <span>NEXT STOP</span>
      <strong>{nextName ?? '—'}</strong>
      {!phone && ship !== null && <em>{ship}</em>}
    </div>
  )
  return (
    <div className="m-shell">
      {navKey}
      <div className="m-strip">
        {nstop}
        <span className="m-grow" />
        {!phone && state !== null && (
          <span className="m-chip m-state" data-testid="strip-state" title={state}>
            {state}
          </span>
        )}
        {!phone && roles}
        {!phone && views}
      </div>
      {phone && views}
      {phone && view === 'phone-mfd' && roles}
    </div>
  )
}

function Head({ role, page, caution, mode, qt }: { role: MfdRole; page: string; caution: { level: string; label: string } | null; mode: 'nav' | 'scm' | null; qt: boolean }): React.JSX.Element {
  if (caution)
    return (
      <div className={`m-gh m-alert m-${caution.level}`} role="alert">
        <b>MASTER CAUTION</b>
        <span>{caution.label}</span>
        <span className="m-md">{caution.level.toUpperCase()}</span>
      </div>
    )
  return (
    <div className="m-gh">
      <b>{ROLE_NAMES[role]}</b>
      <span>› {page}</span>
      {role !== 'foot' && <span className={classes('m-md', mode && `m-${mode}`)}>{(mode?.toUpperCase() ?? '—') + (qt ? ' · QT' : '')}</span>}
    </div>
  )
}

/** A bezel key: the FLIGHT keycap with a lamp bar. It sinks while held; a click (pointer, Enter, Space) presses it. */
function BezelKey({ id, lamp, inert, label, onPress, cls, extra, children }: { id: string; lamp: string; inert: boolean; label: string; onPress: () => void; cls?: string; extra?: string; children?: ReactNode }): React.JSX.Element {
  const motion = usePressMotion(!inert)
  return (
    <button
      type="button"
      className={classes('m-k', cls, extra, inert && 'm-inert', motion.down && 'm-down')}
      data-k={id}
      data-l={lamp || undefined}
      aria-label={label}
      aria-disabled={inert || undefined}
      onClick={() => {
        if (!inert) onPress()
      }}
      {...motion.handlers}
    >
      <span className="m-cap">
        <i className="m-lamp" />
        <span className="m-face">{children}</span>
      </span>
    </button>
  )
}

function FixedKey({ cls, label, lamp, testId, extra, inert = false, onPress, children }: { cls: string; label: string; lamp: string; testId: string; extra?: string; inert?: boolean; onPress: () => void; children: ReactNode }): React.JSX.Element {
  return (
    <span data-testid={testId} style={{ display: 'contents' }}>
      <BezelKey id={label} lamp={lamp} inert={inert} label={label} onPress={onPress} cls={`m-fx ${cls}`} extra={extra}>
        <span className="m-lgd">{children}</span>
      </BezelKey>
    </span>
  )
}

function LeftKeys({ role, pageIx, phone, onPage }: { role: MfdRole; pageIx: number; phone: boolean; onPage: (i: number) => void }): React.JSX.Element {
  return (
    <div className={phone ? 'm-lrow' : 'm-lk'}>
      {ROLE_PAGES[role].map((p, i) => (
        <BezelKey key={i} id={`L${i + 1}`} lamp={i === pageIx ? 'cyan' : ''} inert={false} label={`L${i + 1} ${PAGE_NAMES[p]}`} onPress={() => onPage(i)} />
      ))}
    </div>
  )
}

interface RightProps {
  keys: Partial<Record<RSlot, RAction>>
  ship: HudFrame['ship']
  caution: string | null
  needsNav: boolean
  openGroup: number | null
  sentEmote: EmoteId | null
  onAck: () => void
  onGroup: (g: number) => void
  onEmoteSent: (id: EmoteId) => void
}

const NO_CONTROL: ControlId = 'ping'
const controlOf = (a: RAction | undefined): ControlId => (a?.kind === 'control' ? a.id : NO_CONTROL)

interface Slot {
  slot: RSlot
  view: SlotView | null
  press: () => void
}

/**
 * R1–R5: one `useControl` per slot (five, always, so the hooks keep their order), giving each slot's label for the
 * glass lane and its key for the bezel from the same state.
 */
function useRightSlots(p: RightProps): Slot[] {
  const c1 = useControl(controlOf(p.keys.R1))
  const c2 = useControl(controlOf(p.keys.R2))
  const c3 = useControl(controlOf(p.keys.R3))
  const c4 = useControl(controlOf(p.keys.R4))
  const c5 = useControl(controlOf(p.keys.R5))
  const controls: Record<RSlot, ControlPress> = { R1: c1, R2: c2, R3: c3, R4: c4, R5: c5 }
  const [sent, setSent] = useState<Partial<Record<ControlId, boolean>>>({})
  const flashSent = (id: ControlId): void => {
    setSent((s) => ({ ...s, [id]: true }))
    setTimeout(() => setSent((s) => ({ ...s, [id]: false })), 900)
  }
  const ks = keyStates(p.ship)
  const mode = masterMode(p.ship)
  return R_SLOTS.map((slot) => {
    const view = slotView(slot, p.keys[slot], controls[slot], ks, mode, p, sent)
    return {
      slot,
      view,
      press: () => {
        const press = view?.press
        if (!press) return
        const a = p.keys[slot]
        void press().then((ok) => {
          if (!ok || a?.kind !== 'control') return
          if (EMOTE_IDS_SET.has(a.id)) p.onEmoteSent(a.id as EmoteId)
          else if (REQUESTS.has(a.id)) flashSent(a.id)
        })
      }
    }
  })
}

function RightLabels({ slots }: { slots: Slot[] }): React.JSX.Element {
  return (
    <div className="m-lane m-r">
      {slots.map(({ slot, view }) => (
        <div key={slot} className={classes('m-sl', view ? view.cls : 'm-none')} data-slot={slot}>
          {view && (
            <span>
              <b>{view.name}</b>
              {view.sub && <small>{view.sub}</small>}
            </span>
          )}
        </div>
      ))}
    </div>
  )
}

function RightKeys({ slots, phone }: { slots: Slot[]; phone: boolean }): React.JSX.Element {
  return (
    <div className={phone ? 'm-rrow' : 'm-rk'}>
      {slots.map(({ slot, view, press }) => (
        <BezelKey key={slot} id={slot} lamp={view?.lamp ?? ''} inert={!view || !view.press} label={view ? `${slot} ${view.name}` : slot} onPress={press} />
      ))}
    </div>
  )
}

const EMOTE_IDS_SET = new Set<string>(EMOTE_GROUPS.flatMap((g) => g.emotes))
const REQUESTS = new Set<ControlId>(['atc', 'dock', 'hail', 'ping', 'fltready'])
type KeyIdT = (typeof KEY_IDS)[number]
const SUBS: Partial<Record<KeyIdT, [string, string]>> = { doors: ['OPEN', 'CLOSED'], locks: ['LOCKED', 'OPEN'], gear: ['DOWN', 'UP'] }
const isKeyId = (id: ControlId): id is KeyIdT => (KEY_IDS as readonly string[]).includes(id)
const NAMES: Partial<Record<ControlId, string>> = { dcpl: 'DCPL', gsafe: 'G-SAFE', prox: 'PROX', esp: 'ESP', mode: 'MODE', fltready: 'FLT READY', atc: 'ATC', dock: 'DOCKING', hail: 'HAIL', ping: 'PING', engage: 'ENGAGE' }

interface SlotView {
  name: string
  sub: string
  cls: string
  lamp: string
  press: (() => Promise<boolean>) | null
}

/** One R slot's label, lamp and press, from the reported state (mockup labelFor / lampFor). */
function slotView(slot: RSlot, a: RAction | undefined, ctl: ControlPress, ks: ReturnType<typeof keyStates>, mode: 'nav' | 'scm' | null, p: RightProps, sent: Partial<Record<ControlId, boolean>>): SlotView | null {
  if (!a) return null
  const main = slot === 'R5' ? ' m-main' : ''
  if (a.kind === 'ack') return p.caution ? { name: 'ACK', sub: p.caution, cls: `m-act m-alarm${main}`, lamp: 'amber', press: async () => (p.onAck(), true) } : { name: 'ACK', sub: 'NO ALERT', cls: `m-act m-dis${main}`, lamp: '', press: null }
  if (a.kind === 'group') {
    const g = EMOTE_GROUPS[a.group]
    return { name: g.key, sub: '5 EMOTES', cls: classes('m-act', p.openGroup === a.group && 'm-cur'), lamp: p.openGroup === a.group ? 'cyan' : '', press: async () => (p.onGroup(a.group), true) }
  }
  const id = a.id
  const pend = ctl.pending ? ' m-pend' : ''
  if (EMOTE_IDS_SET.has(id)) return { name: id.toUpperCase(), sub: 'SEND', cls: classes('m-act', p.sentEmote === id && 'm-sent') + pend, lamp: ctl.pending ? 'pend' : p.sentEmote === id ? 'cyan' : '', press: () => ctl.press() }
  if (isKeyId(id)) {
    const st = ks[id]
    const transit = id === 'gear' && (p.ship?.gear === 'deploying' || p.ship?.gear === 'retracting')
    const [on, off] = SUBS[id] ?? ['ON', 'OFF']
    const sub = transit ? 'TRANSIT' : st === null ? '—' : st ? on : off
    return {
      name: id === 'gsafe' ? 'G-SAFE' : id.toUpperCase(),
      sub,
      cls: classes('m-act', st && 'm-on') + main + pend,
      lamp: ctl.pending ? 'pend' : st ? 'green' : '',
      press: st === null ? null : () => ctl.press(st ? 'off' : 'on')
    }
  }
  if (id === 'mode') {
    const need = p.needsNav && mode === 'scm'
    return {
      name: 'MODE',
      sub: need ? 'NAV NEEDED' : (mode?.toUpperCase() ?? '—'),
      cls: classes('m-act', need ? 'm-pend' : mode === 'nav' ? 'm-navc' : mode === 'scm' && 'm-on') + main + pend,
      lamp: ctl.pending || need ? 'pend' : mode === 'nav' ? 'cyan' : mode === 'scm' ? 'green' : '',
      press: mode === null ? null : () => ctl.press(mode === 'nav' ? 'scm' : 'nav')
    }
  }
  if (id === 'engage') {
    const q = p.ship?.quantum
    const ds = driveState(p.ship ?? null)
    const look = ds.look === 'go' ? ' m-go' : ds.look === 'ready' ? ' m-ready' : ds.look === 'wait' ? ' m-wait' : ' m-dis'
    return {
      name: 'ENGAGE',
      sub: ds.text,
      cls: 'm-act' + look + main + pend,
      lamp: ctl.pending ? 'pend' : q?.state === 'traveling' ? 'cyan' : engageReady(p.ship ?? null) ? 'green' : q?.state === 'aligning' ? 'pend' : q?.state === 'cooldown' ? 'amber' : '',
      press: () => ctl.press()
    }
  }
  return { name: NAMES[id] ?? id.toUpperCase(), sub: 'SEND', cls: classes('m-act', sent[id] && 'm-sent') + main + pend, lamp: ctl.pending ? 'pend' : sent[id] ? 'cyan' : '', press: () => ctl.press() }
}
