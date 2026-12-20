import type { ReactNode } from 'react'
import type { ShipSpeeds } from '@core/data/reference'
import { dialScale, effectiveMode, modeFromQdrv, type DialScale } from '@core/flight/dial'
import { footCells, footJurisdiction, sobriety } from '@core/flight/footModel'
import { fmtEta, fmtFixed, fmtGrouped, fmtHeading, fmtSigned, NONE } from '@core/flight/format'
import { engageReady, keyStates, masterMode, quantumDestination, statusCells } from '@core/flight/hudModel'
import { EMOTE_GROUPS, quantumNeedsNav, type MfdPage } from '@core/flight/mfdModel'
import type { ActorView, EmoteId, FootCellId, HudFrame, LogFlightState, ShipFrame, WarningId, WarnState } from '@shared/telemetry'
import { Icon, type IconName } from '../flight/icons'
import { classes } from '../flight/useControl'
import { AltitudeTape, Dial, HealthRing, HeadingTape, PulseTrace, ShieldRing, VsTape } from './instruments'

/** What every page reads: the frame's sections, the log's and the ship's speeds. */
export interface PageData {
  ship: ShipFrame | null
  actor: ActorView | null
  log: LogFlightState
  speeds: ShipSpeeds | null
  /** cells lit by a new warning: they flash once (master caution) */
  flashing: ReadonlySet<string>
  /** the emote group open on EMOTES, and the emote just sent */
  openGroup: number | null
  sentEmote: EmoteId | null
}

const ok = (n: number | null | undefined): n is number => n !== null && n !== undefined && Number.isFinite(n)
const pad3 = (n: number | null | undefined): string => (ok(n) ? String(Math.round(Math.max(0, n))).padStart(3, '0') : NONE)
const pctText = (r: number | null | undefined): string => (ok(r) ? `${Math.round(Math.min(1, Math.max(0, r)) * 100)}%` : NONE)
const word = (t: boolean | null | undefined, on: string, off: string): string => (t === null || t === undefined ? NONE : t ? on : off)
/** amber under 25 %, red under 10 % (the shipped meters' bands) */
const levelColor = (r: number | null | undefined): string | undefined => (!ok(r) ? undefined : r < 0.1 ? 'var(--red)' : r < 0.25 ? 'var(--amber)' : undefined)

/** a reading: its name above a recessed window */
function T({ label, value, unit, cls = '' }: { label: string; value: string; unit?: string; cls?: string }): React.JSX.Element {
  return (
    <div className={classes('m-tile', cls.includes('long') && 'm-long')}>
      <small>{label}</small>
      <div className={classes('m-win', cls.includes('word') && 'm-word')}>
        <span>{value}</span>
        {unit ? <em>{unit}</em> : <i />}
      </div>
    </div>
  )
}

function Track({ ratio, n }: { ratio: number | null | undefined; n: number }): React.JSX.Element {
  const lit = ok(ratio) ? Math.round(Math.min(1, Math.max(0, ratio)) * n) : 0
  return (
    <div className="m-track" style={{ ['--n' as string]: n }}>
      {Array.from({ length: n }, (_, i) => (
        <i key={i} className={i < lit ? 'm-on' : undefined} />
      ))}
    </div>
  )
}

/** a reading that is a level: a segmented bar and its percentage in the window */
function TM({ label, ratio, colored = true, nov = false }: { label: string; ratio: number | null | undefined; colored?: boolean; nov?: boolean }): React.JSX.Element {
  const c = colored ? levelColor(ratio) : undefined
  return (
    <div className="m-tile" style={c ? { ['--c' as string]: c } : undefined}>
      <small>{label}</small>
      <div className={classes('m-win', 'm-mw', nov && 'm-nov')}>
        <Track ratio={ratio} n={10} />
        {!nov && <b>{pctText(ratio)}</b>}
      </div>
    </div>
  )
}

function Big({ label, value, unit, cls = '', wcls = '' }: { label: string; value: string; unit?: string; cls?: string; wcls?: string }): React.JSX.Element {
  return (
    <div className={classes('m-big', cls)}>
      <small className="m-lbl">{label}</small>
      <div className={classes('m-win', wcls)}>
        <span>{value}</span>
        {unit && <em>{unit}</em>}
      </div>
    </div>
  )
}

function Bar({ label, ratio, colored = false }: { label: string; ratio: number | null | undefined; colored?: boolean }): React.JSX.Element {
  const c = colored ? levelColor(ratio) : undefined
  return (
    <div className="m-bar" style={c ? { ['--c' as string]: c } : undefined}>
      <small className="m-lbl">{label}</small>
      <div className="m-slot">
        <Track ratio={ratio} n={20} />
        <div className="m-ticks">
          {Array.from({ length: 11 }, (_, i) => (
            <u key={i} />
          ))}
        </div>
      </div>
      <div className="m-win m-pw">
        <span>{pctText(ratio)}</span>
      </div>
    </div>
  )
}

type Look = '' | 'minor' | 'major' | 'info' | 'off'
function Cell({ id, look, flash, cls, children }: { id: string; look: Look; flash: boolean; cls?: string; children: ReactNode }): React.JSX.Element {
  return (
    <div className={classes('m-cell', cls, look && `m-${look}`, flash && 'm-flash')} data-c={id} data-look={look || 'dark'}>
      <span>{children}</span>
    </div>
  )
}

const two = (a: string, b: string): ReactNode => (
  <>
    {a}
    <br />
    {b}
  </>
)

const WARN_LOOK: Record<WarnState, Look> = { nominal: '', off: 'off', minor: 'minor', minorFlashing: 'minor', major: 'major', majorFlashing: 'major' }
const warnLook = (s: WarnState | null | undefined): Look => (s ? WARN_LOOK[s] : '')
export const WARNINGS: [WarningId, string][] = [
  ['pwr', 'PWR'],
  ['thr', 'THR'],
  ['shld', 'SHLD'],
  ['wpn', 'WPN'],
  ['cool', 'COOL'],
  ['qdrv', 'QDRV'],
  ['radr', 'RADR'],
  ['prox', 'PROX'],
  ['hit', 'HIT'],
  ['misl', 'MISL']
]
export const FOOT_LABELS: [FootCellId, ReactNode, string][] = [
  ['eva', 'EVA', 'EVA'],
  ['armistice', two('ARMIS', 'TICE'), 'ARMISTICE'],
  ['noAir', 'NO AIR', 'NO AIR'],
  ['radiation', two('RADIA', 'TION'), 'RADIATION'],
  ['tooHot', two('TOO', 'HOT'), 'TOO HOT'],
  ['tooCold', two('TOO', 'COLD'), 'TOO COLD'],
  ['lowOxygen', two('LOW', 'OXYGEN'), 'LOW OXYGEN'],
  ['hungry', 'HUNGRY', 'HUNGRY'],
  ['thirsty', 'THIRSTY', 'THIRSTY'],
  ['drunk', 'DRUNK', 'DRUNK'],
  ['wanted', 'WANTED', 'WANTED'],
  ['downed', 'DOWNED', 'DOWNED']
]

/** the speed dial's scale for the ship and its mode (the reported one, else QDRV's, else SCM), or none */
function speedScale(d: PageData): DialScale | null {
  if (!d.speeds) return null
  const mode = effectiveMode(masterMode(d.ship), modeFromQdrv(d.ship?.warnings ?? null), 'scm')
  const s = dialScale(d.speeds, mode)
  return s.end > 0 ? s : null
}
const G_SCALE: DialScale = { end: 9, major: 1, minor: 0.5, redLine: 7, band: null }

const modeText = (d: PageData): string => masterMode(d.ship)?.toUpperCase() ?? NONE
const shieldLow = (d: PageData): string => {
  const f = d.ship?.shields?.faces
  return f && f.length > 0 ? String(Math.round(Math.min(...f) * 100)) : NONE
}

/** the drive's state in words, and its look */
export function driveState(ship: ShipFrame | null): { text: string; look: 'go' | 'ready' | 'wait' | 'dark' } {
  const q = ship?.quantum
  if (!q) return { text: NONE, look: 'dark' }
  if (q.state === 'traveling') return { text: `ETA ${fmtEta(q.etaSeconds)}`, look: 'go' }
  if (q.state === 'cooldown') return { text: 'COOLDOWN', look: 'wait' }
  if (q.state === 'off') return { text: ship?.masterMode === 'scm' ? 'NEEDS NAV' : 'OFF', look: 'dark' }
  if (engageReady(ship)) return { text: 'READY', look: 'ready' }
  if (q.state === 'idle') return { text: 'IDLE', look: 'dark' }
  return { text: q.spool < 1 ? 'SPOOLING' : 'CALIBRATING', look: 'wait' }
}

function shipDeck(d: PageData): Record<string, { look: Look; sub: string }> {
  const k = keyStates(d.ship)
  const transit = d.ship?.gear === 'deploying' || d.ship?.gear === 'retracting'
  const cell = (t: boolean | null, on: string, off: string): { look: Look; sub: string } => ({ look: t ? 'info' : '', sub: word(t, on, off) })
  return {
    gear: { look: k.gear ? 'info' : '', sub: transit ? 'TRANSIT' : word(k.gear, 'DOWN', 'UP') },
    vtol: cell(k.vtol, 'ON', 'OFF'),
    doors: cell(k.doors, 'OPEN', 'CLOSED'),
    locks: cell(k.locks, 'LOCKED', 'OPEN'),
    lights: cell(k.lights, 'ON', 'OFF'),
    all: { look: k.all ? 'info' : '', sub: k.all === null ? NONE : k.all ? 'ALL ON' : 'PARTIAL' }
  }
}

interface PageDef {
  dom: (d: PageData) => ReactNode
  reads: (d: PageData) => ReactNode[]
}

const R = {
  speed: (d: PageData) => <T key="spd" label="SPEED" value={pad3(d.ship?.speed)} unit="m/s" />,
  mode: (d: PageData) => <T key="mode" label="MODE" value={modeText(d)} cls="word" />,
  hull: (d: PageData) => <TM key="hull" label="HULL" ratio={d.ship?.hull} />,
  h2: (d: PageData) => <TM key="h2" label="HYDROGEN" ratio={d.ship?.hydrogen} />,
  qf: (d: PageData) => <TM key="qf" label="QUANTUM FUEL" ratio={d.ship?.quantumFuel} />,
  shmin: (d: PageData) => <T key="shmin" label="SHIELD LOW FACE" value={shieldLow(d)} unit="%" />,
  vs: (d: PageData) => <T key="vs" label="VERTICAL SPEED" value={fmtSigned(d.ship?.verticalSpeed ?? null)} unit="m/s" />,
  agl: (d: PageData) => <T key="agl" label="ABOVE GROUND" value={fmtGrouped(d.ship?.radarAltitude ?? null)} unit="m" />,
  gmax: (d: PageData) => <T key="gmax" label="PEAK G" value={fmtFixed(d.ship?.gMax ?? null, 1)} unit="g" />,
  boost: (d: PageData) => <TM key="boost" label="BOOST" ratio={d.ship?.boost?.reserves} colored={false} nov />,
  hp: (d: PageData) => <T key="hp" label="HEALTH" value={ok(d.actor?.health) ? String(Math.round(d.actor.health * 100)) : NONE} unit="%" />,
  bpm: (d: PageData) => <T key="bpm" label="HEART" value={ok(d.actor?.heartRate) ? String(Math.round(d.actor.heartRate)) : NONE} unit="bpm" />,
  btemp: (d: PageData) => <T key="btemp" label="BODY TEMP" value={fmtFixed(d.actor?.bodyTemperature ?? null, 1)} unit="°C" />,
  wallet: (d: PageData) => <T key="wallet" label="WALLET" value={fmtGrouped(d.actor?.wallet ?? null)} unit="aUEC" cls="long" />,
  o2: (d: PageData) => <TM key="o2" label="OXYGEN" ratio={d.actor?.oxygen} />,
  water: (d: PageData) => <TM key="water" label="WATER" ratio={d.actor?.thirst} />,
  food: (d: PageData) => <TM key="food" label="FOOD" ratio={d.actor?.hunger} />
}

function StatusDom(d: PageData): ReactNode {
  const cells = statusCells({ ship: d.ship, actor: d.actor } as HudFrame, d.log)
  const STAT: [keyof typeof cells, ReactNode][] = [
    ['landed', 'LANDED'],
    ['gearDown', two('GEAR', 'DOWN')],
    ['doorsOpen', two('DOORS', 'OPEN')],
    ['qtActive', two('QT', 'ACTIVE')],
    ['armistice', two('ARMIS', 'TICE')]
  ]
  return (
    <div className="m-d-stat">
      <div className="m-matrix m-mx5">
        {WARNINGS.map(([id, label]) => (
          <Cell key={id} id={id} look={warnLook(d.ship?.warnings?.[id])} flash={d.flashing.has(id)}>
            {label}
          </Cell>
        ))}
      </div>
      <div className="m-matrix m-mx5">
        {STAT.map(([id, label]) => (
          <Cell key={id} id={id} look={cells[id] ? 'info' : ''} flash={false}>
            {label}
          </Cell>
        ))}
      </div>
    </div>
  )
}

const FOOT_LOOK: Record<string, Look> = { on: 'info', minor: 'minor', major: 'major', off: '', na: '' }

/** every page: one dominant instrument and exactly four readings (mockup "Roles, pages and key labels") */
export const PAGES: Record<MfdPage, PageDef> = {
  flight: {
    dom: (d) => <Dial scale={speedScale(d)} value={d.ship?.speed ?? null} text={pad3(d.ship?.speed)} unit="M/S" testId="mfd-speed" />,
    reads: (d) => [R.boost(d), <T key="hdg" label="HEADING" value={fmtHeading(d.ship?.heading ?? null)} />, <T key="alt" label="ALTITUDE" value={fmtGrouped(d.ship?.altitude ?? null)} unit="m" />, R.vs(d)]
  },
  nav: {
    dom: (d) => (
      <div className="m-d-nav">
        <HeadingTape heading={d.ship?.heading ?? null} text={fmtHeading(d.ship?.heading ?? null)} />
        <div className="m-lower">
          <AltitudeTape altitude={d.ship?.altitude ?? null} agl={d.ship?.radarAltitude ?? null} />
          <VsTape vs={d.ship?.verticalSpeed ?? null} />
        </div>
      </div>
    ),
    reads: (d) => [R.agl(d), R.vs(d), <T key="g" label="G LOAD" value={fmtFixed(d.ship?.g ?? null, 1)} unit="g" />, R.gmax(d)]
  },
  land: {
    dom: (d) => (
      <div className="m-d-land">
        <AltitudeTape altitude={d.ship?.altitude ?? null} agl={d.ship?.radarAltitude ?? null} />
        <div className="m-nums">
          <Big label="ABOVE GROUND" value={fmtGrouped(d.ship?.radarAltitude ?? null)} unit="m" />
          <Big label="VERTICAL SPEED" value={fmtSigned(d.ship?.verticalSpeed ?? null)} unit="m/s" />
        </div>
      </div>
    ),
    reads: (d) => {
      const deck = shipDeck(d)
      return [<T key="gear" label="GEAR" value={deck.gear.sub} cls="word" />, <T key="doors" label="DOORS" value={deck.doors.sub} cls="word" />, <T key="landed" label="LANDED" value={word(d.ship?.landed, 'YES', 'NO')} cls="word" />, R.speed(d)]
    }
  },
  quantum: {
    dom: (d) => {
      const q = d.ship?.quantum ?? null
      const drive = driveState(d.ship)
      const needsNav = quantumNeedsNav(d.ship, d.log)
      return (
        <div className="m-d-q">
          <Big label="DESTINATION" value={quantumDestination(d.ship, d.log) ?? NONE} cls="m-dest" wcls="m-word m-sm" />
          <Bar label="SPOOL" ratio={q && q.state !== 'off' ? q.spool : null} />
          <Bar label="CALIBRATION" ratio={q && q.state !== 'off' ? q.calibration : null} />
          <Big label={needsNav ? 'QUANTUM ALIGNING · NAV NEEDED' : 'DRIVE'} value={needsNav ? 'SWITCH TO NAV' : drive.text} wcls={classes('m-word', needsNav ? 'm-wait' : `m-${drive.look}`)} />
        </div>
      )
    },
    reads: (d) => [R.qf(d), R.h2(d), R.mode(d), R.speed(d)]
  },
  status: { dom: StatusDom, reads: (d) => [R.shmin(d), R.hull(d), R.h2(d), R.qf(d)] },
  power: {
    dom: (d) => {
      const k = keyStates(d.ship)
      const look = (t: boolean | null): Look => (t ? 'info' : '')
      return (
        <div className="m-d-pwr">
          <Cell id="p_all" look={look(k.all)} flash={false} cls="m-all">
            ALL
          </Cell>
          <div className="m-bus">
            <i className="m-v" />
            <i className="m-h0" />
            <i className="m-h m-h1" />
            <i className="m-h m-h2" />
            <i className="m-h m-h3" />
          </div>
          <Cell id="p_shld" look={look(k.shld)} flash={false} cls="m-c1">
            SHLD
          </Cell>
          <Cell id="p_thr" look={look(k.thr)} flash={false} cls="m-c2">
            THR
          </Cell>
          <Cell id="p_wpn" look={look(k.wpn)} flash={false} cls="m-c3">
            WPN
          </Cell>
        </div>
      )
    },
    reads: (d) => [R.hull(d), R.shmin(d), R.mode(d), R.speed(d)]
  },
  shields: {
    dom: (d) => (
      <div className="m-d-ring">
        <ShieldRing faces={d.ship?.shields?.faces ?? null} />
      </div>
    ),
    reads: (d) => {
      const k = keyStates(d.ship)
      return [R.shmin(d), R.hull(d), <T key="shpw" label="SHIELD POWER" value={word(k.shld, 'ON', 'OFF')} cls="word" />, <T key="wppw" label="WEAPON POWER" value={word(k.wpn, 'ON', 'OFF')} cls="word" />]
    }
  },
  ship: {
    dom: (d) => {
      const deck = shipDeck(d)
      const names: [string, string][] = [
        ['gear', 'GEAR'],
        ['vtol', 'VTOL'],
        ['doors', 'DOORS'],
        ['locks', 'LOCKS'],
        ['lights', 'LIGHTS'],
        ['all', 'POWER']
      ]
      return (
        <div className="m-matrix m-d-ship">
          {names.map(([id, name]) => (
            <Cell key={id} id={`s_${id}`} look={deck[id].look} flash={false}>
              {name}
              <small>{deck[id].sub}</small>
            </Cell>
          ))}
        </div>
      )
    },
    reads: (d) => [R.h2(d), R.qf(d), R.mode(d), R.speed(d)]
  },
  fuel: {
    dom: (d) => (
      <div className="m-d-fuel">
        {(
          [
            ['HYDROGEN', d.ship?.hydrogen],
            ['QUANTUM', d.ship?.quantumFuel]
          ] as const
        ).map(([label, r]) => {
          const lit = ok(r) ? Math.round(Math.min(1, Math.max(0, r)) * 20) : 0
          const c = levelColor(r)
          return (
            <div key={label} className="m-tank" style={c ? { ['--c' as string]: c } : undefined}>
              <small className="m-lbl">{label}</small>
              <div className="m-vslot">
                {Array.from({ length: 20 }, (_, i) => (
                  <i key={i} className={19 - i < lit ? 'm-on' : undefined} />
                ))}
              </div>
              <div className="m-win">
                <span>{pctText(r)}</span>
              </div>
            </div>
          )
        })}
      </div>
    ),
    reads: (d) => [R.hull(d), R.mode(d), <T key="qst" label="DRIVE" value={driveState(d.ship).text} cls="word" />, R.speed(d)]
  },
  maneuver: {
    dom: (d) => <Dial scale={G_SCALE} value={d.ship?.g ?? null} text={fmtFixed(d.ship?.g ?? null, 1)} unit="G LOAD" peak={d.ship?.gMax ?? null} />,
    reads: (d) => [R.speed(d), R.gmax(d), R.boost(d), R.mode(d)]
  },
  threat: {
    dom: (d) => (
      <div className="m-matrix m-d-threat">
        {(['radr', 'prox', 'hit', 'misl'] as const).map((id) => (
          <Cell key={id} id={id} look={warnLook(d.ship?.warnings?.[id])} flash={d.flashing.has(id)}>
            {id.toUpperCase()}
          </Cell>
        ))}
      </div>
    ),
    reads: (d) => [R.shmin(d), R.hull(d), R.speed(d), R.mode(d)]
  },
  vitals: {
    dom: (d) => (
      <div className="m-d-vit">
        <HealthRing health={d.actor?.health ?? null} />
        <div className="m-pulse">
          <PulseTrace bpm={d.actor?.heartRate ?? null} />
          <div className="m-win">
            <span>{ok(d.actor?.heartRate) ? String(Math.round(d.actor.heartRate)) : NONE}</span>
            <em>bpm</em>
          </div>
        </div>
      </div>
    ),
    reads: (d) => [R.o2(d), R.water(d), R.btemp(d), R.wallet(d)]
  },
  body: {
    dom: (d) => (
      <div className="m-d-body">
        <Bar label="OXYGEN" ratio={d.actor?.oxygen} colored />
        <Bar label="FOOD" ratio={d.actor?.hunger} colored />
        <Bar label="WATER" ratio={d.actor?.thirst} colored />
        <Bar label="SOBRIETY" ratio={sobriety(d.actor?.intoxication ?? null)} colored />
      </div>
    ),
    reads: (d) => [R.hp(d), R.bpm(d), R.btemp(d), R.wallet(d)]
  },
  outside: {
    dom: (d) => {
      const o = d.actor?.outside
      return (
        <div className="m-d-out">
          <Big label="TEMPERATURE" value={ok(o?.temperature) ? String(Math.round(o.temperature)) : NONE} unit="°C" />
          <Big label="AIR" value={word(o?.breathable, 'BREATHABLE', 'NOT BREATHABLE')} cls="m-air" wcls="m-word" />
        </div>
      )
    },
    reads: (d) => {
      const o = d.actor?.outside
      return [
        <T key="grav" label="GRAVITY" value={fmtFixed(o?.gravity ?? null, 1)} unit="g" />,
        <T key="press" label="PRESSURE" value={fmtFixed(o?.pressure ?? null, 1)} unit="atm" />,
        <T key="rad" label="RADIATION" value={fmtFixed(o?.radiation ?? null, 1)} unit="rem/s" />,
        <T key="juris" label="JURISDICTION" value={footJurisdiction(d.actor, d.log) ?? NONE} cls="word" />
      ]
    }
  },
  emotes: {
    dom: (d) => (
      <div className="m-d-emo">
        {EMOTE_GROUPS.map((g, gi) => (
          <div key={g.name} className={classes('m-erow', d.openGroup === gi && 'm-sel')}>
            <small>{g.name}</small>
            {g.emotes.map((id) => (
              <div key={id} className={classes('m-emo', d.sentEmote === id && 'm-sent')}>
                <div className="m-dome">
                  <Icon name={EMOTE_ICONS[id]} />
                </div>
                <span>{id.toUpperCase()}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    ),
    reads: (d) => [R.hp(d), R.o2(d), R.water(d), R.bpm(d)]
  },
  fstatus: {
    dom: (d) => {
      const cells = footCells(d.actor, d.log)
      return (
        <div className="m-d-fst">
          <div className="m-matrix m-mx4">
            {FOOT_LABELS.map(([id, label]) => (
              <Cell key={id} id={`f_${id}`} look={FOOT_LOOK[cells[id]]} flash={d.flashing.has(`f_${id}`)}>
                {label}
              </Cell>
            ))}
          </div>
        </div>
      )
    },
    reads: (d) => [R.hp(d), R.o2(d), R.water(d), R.food(d)]
  }
}

export const EMOTE_ICONS: Record<EmoteId, IconName> = {
  wave: 'hand-waving',
  greet: 'handshake',
  salute: 'medal-military',
  bow: 'hands-praying',
  whistle: 'mood-sing',
  agree: 'thumbs-up',
  disagree: 'thumbs-down',
  come: 'arrows-in',
  wait: 'hand-palm',
  point: 'hand-pointing',
  cheer: 'confetti',
  clap: 'hands-clapping',
  laugh: 'mood-happy',
  cry: 'mood-cry',
  gasp: 'mood-surprised',
  dance: 'music-notes',
  flex: 'barbell',
  sit: 'armchair',
  sleep: 'bed',
  taunt: 'mood-tongue'
}
