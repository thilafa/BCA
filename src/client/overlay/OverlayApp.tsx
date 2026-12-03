import { useCallback, useEffect, useMemo, useState } from 'react'
import type { AppState } from '@core/model/types'
import type { PlanView } from '@core/plan/buildPlan'
import type { CameraDirection } from '@shared/camera'
import type { OverlayPatch, OverlayRuntime, OverlaySettings } from '@shared/protocol'
import { useBca } from '../BcaProvider'
import type { AckResult } from '../connection'
import { holdLetters } from '../components/hold/dropGroups'
import { useShipHologram } from '../components/hold/holoClient'
import { messageOf } from '../components/manifest/manifestModel'
import { OverlayBar } from './OverlayBar'
import { OverlayCard } from './OverlayCard'
import { CardSizes, CornerSymbol, DragHandle, OverlayMenu, usePieceSize } from './OverlayEdit'
import { barPlaces, barText, CARD_MAX, CARD_MIN, clampPiece, overlayScene, overlaySteps, stepIndex, type PieceBox } from './overlayModel'
import './overlay.css'

/** shown in edit mode when the PC refuses an overlay control without saying why */
export const OVERLAY_REFUSED = 'OVERLAY CONTROL REFUSED'

/** the runtime before the PC has sent one: playing, shown, no steps taken */
const PLAYING: OverlayRuntime = { mode: 'playing', hidden: false, ticks: 0 }

/**
 * The overlay page (§5), drawn at `/overlay` in BCA's transparent window over the game: the next-stop bar, the hold
 * card and the corner symbol; in edit mode the dim layer, the grips and the menu. Nothing until the first snapshot
 * and the overlay settings are in.
 */
export function OverlayApp(): React.JSX.Element {
  const { state, plan, settings } = useBca()
  useEffect(() => {
    document.body.classList.add('overlay')
    return () => document.body.classList.remove('overlay')
  }, [])
  if (!state || !plan || !settings?.overlay) return <></>
  return <OverlayPage state={state} plan={plan} layout={settings.overlay} />
}

/** a piece being dragged or resized: where it is drawn until the saved settings follow */
interface Drafts {
  bar?: BarPlace
  card?: CardPlace
}
type BarPlace = Pick<OverlaySettings['bar'], 'x' | 'y'>
type CardPlace = Pick<OverlaySettings['card'], 'x' | 'y' | 'width'>

function OverlayPage({ state, plan, layout }: { state: AppState; plan: PlanView; layout: OverlaySettings }): React.JSX.Element {
  const api = useBca()
  const { view, locations, updateSettings, overlayMode, overlayStep, overlayHover, releaseHeld, setCamera } = api
  const runtime = api.overlay ?? PLAYING
  const editing = runtime.mode === 'editing'

  const [error, setError] = useState<string | null>(null)
  /** an overlay request: a refusal or a lost connection shows in edit mode, never as an unhandled rejection */
  const settle = useCallback((p: Promise<AckResult | void>, done?: () => void): void => {
    p.then(
      (r) => setError(r && !r.ok ? (r.error ?? OVERLAY_REFUSED) : null),
      (e: unknown) => setError(messageOf(e))
    ).finally(() => done?.())
  }, [])
  const save = (overlay: OverlayPatch, done?: () => void): void => settle(updateSettings({ overlay }), done)

  const nameById = useMemo(() => new Map(locations.map((l) => [l.id, l.name])), [locations])
  const nameOf = useCallback((id: string): string => nameById.get(id) ?? id, [nameById])

  // the stop shown and its steps (UNLOAD, then one per destination, the one dropped last first)
  const scene = useMemo(() => overlayScene(view?.held ?? null, plan), [view?.held, plan])
  const steps = useMemo(() => overlaySteps(scene.work, holdLetters(plan.stops, plan.hold.boxes, nameOf), nameOf), [scene.work, plan, nameOf])
  // a new stop (another place, or held / not held) starts on step 1: the ticks counted from where they stood then
  const sceneKey = `${scene.locationId ?? ''}|${scene.held}`
  const [anchor, setAnchor] = useState({ key: sceneKey, base: 0 })
  if (anchor.key !== sceneKey) setAnchor({ key: sceneKey, base: runtime.ticks })
  const index = stepIndex(runtime.ticks, anchor.key === sceneKey ? anchor.base : runtime.ticks, steps.length)

  const places = barPlaces(state, plan, view)
  const text = barText(places.at && nameOf(places.at), places.next && nameOf(places.next))

  const hologram = useShipHologram(plan.hold.hold, layout.hologram)

  // the menu opens on the symbol in edit mode only, and closes with it
  const [menu, setMenu] = useState(false)
  useEffect(() => {
    if (!editing) setMenu(false)
  }, [editing])

  // the pieces where they are drawn: a drag's draft over the saved place, always kept on the display
  const [drafts, setDrafts] = useState<Drafts>({})
  const [barSize, measureBar] = usePieceSize()
  const [cardSize, measureCard] = usePieceSize()
  const barAt = (p: { x: number; y: number }): PieceBox => clampPiece({ x: p.x, y: p.y, ...barSize })
  const cardAt = (p: { x: number; y: number; width: number }): PieceBox => clampPiece({ ...p, height: cardSize.height }, CARD_MIN, CARD_MAX)
  // where each piece is drawn: the draft while one is held, else the saved place
  const barBox = barAt(drafts.bar ?? layout.bar)
  const cardBox = cardAt(drafts.card ?? layout.card)
  const forget = (piece: keyof Drafts) => (): void => setDrafts(({ [piece]: _, ...rest }) => rest)

  // a drag moves the piece from its saved place (the drafts only follow it)
  const barRest = barAt(layout.bar)
  const cardRest = cardAt(layout.card)
  const movedBar = (dx: number, dy: number): BarPlace => {
    const b = barAt({ x: barRest.x + dx, y: barRest.y + dy })
    return { x: b.x, y: b.y }
  }
  const movedCard = (dx: number, dy: number): CardPlace => {
    const b = cardAt({ x: cardRest.x + dx, y: cardRest.y + dy, width: cardRest.width })
    return { x: b.x, y: b.y, width: b.width }
  }
  // the corner handle: the left edge stays, the width follows the pointer
  const resizedCard = (dx: number): CardPlace => {
    const left = cardRest.x - cardRest.width / 2
    const width = Math.max(CARD_MIN, Math.min(CARD_MAX, cardRest.width + dx))
    const b = cardAt({ x: left + width / 2, y: cardRest.y, width })
    return { x: b.x, y: b.y, width: b.width }
  }

  const step = (delta: 1 | -1): void => settle(overlayStep(delta))
  const turnCamera = (direction: CameraDirection): void => settle(setCamera(direction))

  const shown = !runtime.hidden
  const opacity = editing ? 1 : layout.opacity
  return (
    <div className={`overlay-root ${editing ? 'editing' : 'playing'}`}>
      {shown && editing && <div className="overlay-dim" />}
      {shown && layout.bar.visible && (
        <OverlayBar
          text={text}
          box={barBox}
          editing={editing}
          opacity={opacity}
          measure={measureBar}
          chrome={
            editing && (
              <DragHandle
                label="DRAG"
                className="overlay-drag"
                onMove={(dx, dy) => setDrafts((d) => ({ ...d, bar: movedBar(dx, dy) }))}
                onEnd={(dx, dy) => {
                  const bar = movedBar(dx, dy)
                  setDrafts((d) => ({ ...d, bar }))
                  save({ bar }, forget('bar'))
                }}
                onCancel={forget('bar')}
              >
                DRAG
              </DragHandle>
            )
          }
        />
      )}
      {shown && layout.card.visible && (
        <OverlayCard
          scene={scene}
          steps={steps}
          index={index}
          box={cardBox}
          editing={editing}
          opacity={opacity}
          canvas={plan.hold.hold ? { hold: hologram.shownHold ?? plan.hold.hold, direction: view?.camera ?? null, hologram: hologram.drawn } : null}
          onStep={step}
          onDirection={editing ? turnCamera : undefined}
          measure={measureCard}
          chrome={
            editing && (
              <>
                <DragHandle
                  label="DRAG"
                  className="overlay-drag"
                  onMove={(dx, dy) => setDrafts((d) => ({ ...d, card: movedCard(dx, dy) }))}
                  onEnd={(dx, dy) => {
                    const card = movedCard(dx, dy)
                    setDrafts((d) => ({ ...d, card }))
                    save({ card: { x: card.x, y: card.y } }, forget('card'))
                  }}
                  onCancel={forget('card')}
                >
                  DRAG
                </DragHandle>
                <CardSizes width={cardBox.width} onWidth={(width) => save({ card: { width } })} />
                <DragHandle
                  label="RESIZE"
                  className="overlay-resize"
                  onMove={(dx) => setDrafts((d) => ({ ...d, card: resizedCard(dx) }))}
                  onEnd={(dx) => {
                    const card = resizedCard(dx)
                    setDrafts((d) => ({ ...d, card }))
                    save({ card: { x: card.x, width: card.width } }, forget('card'))
                  }}
                  onCancel={forget('card')}
                />
              </>
            )
          }
        />
      )}
      {shown && editing && menu && (
        <OverlayMenu
          bar={layout.bar.visible}
          card={layout.card.visible}
          hologram={layout.hologram}
          opacity={layout.opacity}
          held={!!view?.held}
          onBar={(visible) => save({ bar: { visible } })}
          onCard={(visible) => save({ card: { visible } })}
          onHologram={(on) => save({ hologram: on })}
          onOpacity={(o) => save({ opacity: o })}
          onNextStop={() => settle(releaseHeld())}
          onDone={() => settle(overlayMode('playing'))}
        />
      )}
      {shown && editing && error && (
        <p className="label amber overlay-error" role="alert">
          {error}
        </p>
      )}
      <CornerSymbol
        editing={editing}
        onHover={(over) => settle(overlayHover(over))}
        onClick={() => (editing ? setMenu((m) => !m) : settle(overlayMode('editing')))}
      />
    </div>
  )
}
