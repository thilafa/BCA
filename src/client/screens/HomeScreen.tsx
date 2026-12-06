import { useState } from 'react'
import { useBca } from '../BcaProvider'
import { guideSteps, setUpPending } from '../guide/guideModel'
import { GUIDE } from '../guide/guideText'
import { MODULES, viewLabel, type HudContext, type NavMemory, type ViewId } from '../nav/nav'
import '../nav/nav.css'

/** what Settings holds, as the approved mockup's SETTINGS chips (descriptive only, ruling N4) */
const SETTINGS_CHIPS = ['GAME', 'SCREENS', 'ABOUT']

/** the guide's steps, short, as the SET UP card's chips */
const SET_UP_CHIPS = ['SHIP', 'GAME LOG', 'SCANNING', 'FIRST CONTRACT']

function moduleOf(id: (typeof MODULES)[number]['id']): (typeof MODULES)[number] {
  const m = MODULES.find((x) => x.id === id)
  if (!m) throw new Error(`no module ${id}`)
  return m
}
const CARGO = moduleOf('cargo')
const HUD = moduleOf('hud')

export interface HomeScreenProps {
  /** this screen's navigation memory: its start view, the HUD's last context, the last CARGO view */
  nav: Pick<NavMemory, 'start' | 'hudContext' | 'lastCargo'>
  /** opens a view; `asStart` also makes it this screen's start view */
  onOpen: (v: ViewId, opts: { hudContext?: HudContext; asStart: boolean }) => void
  /** SET UP: the getting-started guide */
  onSetUp: () => void
}

const Icon = ({ d, stroke = 'var(--cyan)', size = 44 }: { d: React.ReactNode; stroke?: string; size?: number }): React.JSX.Element => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
)

function Card({ name, icon, chips, foot, lit, muted, onClick }: {
  name: string
  icon: React.ReactNode
  chips: string[]
  foot?: string | null
  lit?: boolean
  muted?: boolean
  onClick: () => void
}): React.JSX.Element {
  return (
    <button type="button" className={`home-card${lit ? ' lit' : ''}`} onClick={onClick}>
      {icon}
      <span className={`home-card-name${muted ? ' muted' : ''}`}>{name}</span>
      {/* the chips describe the card; its name stays the module's */}
      <span className="home-chips" aria-hidden="true">
        {chips.map((c) => (
          <span key={c} className="home-chip">
            {c}
          </span>
        ))}
      </span>
      <span className="home-card-fill" />
      {foot && <span className="home-foot">{foot}</span>}
    </button>
  )
}

/**
 * HOME (spec §5, §8), from the approved launcher (docs/design/navigation/Main.dc.html): a card per module with its views
 * and where this screen was last, SETTINGS, MARKET and CRAFTING under LATER; HUD opens a SHIP / ON FOOT picker. On the
 * PC, during the first run, a SET UP card comes first and opens the getting-started guide.
 */
export function HomeScreen({ nav, onOpen, onSetUp }: HomeScreenProps): React.JSX.Element {
  const { local, state, settings, status } = useBca()
  const [picking, setPicking] = useState(false)
  /** OPEN THIS AT START ON THIS SCREEN: on by default, for this visit of Home */
  const [asStart, setAsStart] = useState(true)
  const setUp = local && setUpPending(state, settings, status?.log)
  const steps = setUp && state && settings ? guideSteps(state, settings, status?.log) : null
  const lastCargo = CARGO.views.find((v) => v.id === nav.lastCargo)
  const lastHud = HUD.views.find((v) => v.hudContext === nav.hudContext)
  const startModule = nav.start === 'hud' ? 'hud' : nav.start?.startsWith('cargo/') ? 'cargo' : null

  return (
    <div className="home">
      <div className="home-head">
        <h1 className="home-title">OPEN ON THIS SCREEN</h1>
        {nav.start && <span className="home-foot">this screen opens at start: {viewLabel(nav.start, nav.hudContext)}</span>}
      </div>

      {!picking ? (
        <>
          <div className="home-grid">
            {setUp && (
              <Card
                name={GUIDE.setUp}
                icon={<Icon d={<path d="M4 6h10M4 12h10M4 18h6M15 17l2 2 4-4" />} />}
                chips={SET_UP_CHIPS}
                foot={steps ? GUIDE.done(steps.filter((s) => s.done).length, steps.length) : null}
                onClick={onSetUp}
              />
            )}
            <Card
              name={CARGO.label}
              icon={<Icon d={<path d="M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8" />} />}
              chips={CARGO.views.map((v) => v.label)}
              foot={lastCargo && `last here: ${lastCargo.label}`}
              lit={startModule === 'cargo'}
              onClick={() => onOpen(lastCargo?.id ?? 'cargo/manifest', { asStart })}
            />
            <Card
              name={HUD.label}
              icon={
                <Icon
                  d={
                    <>
                      <circle cx="12" cy="13" r="8" />
                      <path d="M12 13l4-4M7 17h10" />
                    </>
                  }
                />
              }
              chips={HUD.views.map((v) => v.label)}
              foot={lastHud && `last here: ${lastHud.label}`}
              lit={startModule === 'hud'}
              onClick={() => setPicking(true)}
            />
            <Card
              name="SETTINGS"
              muted
              icon={
                <Icon
                  stroke="var(--steel)"
                  d={
                    <>
                      <circle cx="12" cy="12" r="3" />
                      <path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2" />
                    </>
                  }
                />
              }
              chips={SETTINGS_CHIPS}
              // Settings is somewhere to change things, not a place to start in
              onClick={() => onOpen('settings', { asStart: false })}
            />
          </div>

          <div className="home-later-rule">
            <span>LATER</span>
            <span className="home-later-line" />
          </div>
          <div className="home-grid" role="group" aria-label="LATER">
            <div className="home-later">
              <Icon size={26} stroke="var(--dim)" d={<path d="M14 4l6 6-9 9H5v-6zM12 6l6 6" />} />
              <span>MARKET</span>
            </div>
            <div className="home-later">
              <Icon size={26} stroke="var(--dim)" d={<path d="M4 20l7-7M14 4l6 6-3 3-6-6zM9 9l6 6" />} />
              <span>CRAFTING</span>
            </div>
          </div>
        </>
      ) : (
        <div className="home-picker">
          <div className="home-picker-head">
            <button type="button" className="home-back" aria-label="Back to the modules" onClick={() => setPicking(false)}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--text)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M15 5l-7 7 7 7" />
              </svg>
            </button>
            <span className="home-picker-name">{HUD.label}</span>
          </div>
          <div className="home-tiles">
            {HUD.views.map((v) => (
              <button
                key={v.label}
                type="button"
                className={`home-tile${v.hudContext === nav.hudContext ? ' lit' : ''}`}
                aria-label={v.label}
                onClick={() => onOpen('hud', { hudContext: v.hudContext, asStart })}
              >
                {/* a sketch of the view's layout: the SHIP HUD has two bands under its panels, ON FOOT one */}
                <span className={`home-sketch ${v.hudContext === 'foot' ? 'foot' : 'ship'}`} aria-hidden="true">
                  <span />
                  <span />
                  <span />
                  <span className="wide" />
                  {v.hudContext !== 'foot' && <span className="wide" />}
                </span>
                <span className="home-tile-name">{v.label}</span>
              </button>
            ))}
          </div>
          <label className="home-start">
            <input type="checkbox" checked={asStart} onChange={(e) => setAsStart(e.target.checked)} />
            OPEN THIS AT START ON THIS SCREEN
          </label>
        </div>
      )}
    </div>
  )
}
