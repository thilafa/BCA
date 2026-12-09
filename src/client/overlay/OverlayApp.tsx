import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { commodityCodes } from '@core/model/commodityCodes'
import type { AppState } from '@core/model/types'
import type { PlanView } from '@core/plan/buildPlan'
import type { CameraDirection } from '@shared/camera'
import type { OverlayPatch, OverlayRuntime, OverlaySettings } from '@shared/protocol'
import { useBca } from '../BcaProvider'
import type { AckResult } from '../connection'
import { holdLetters } from '../components/hold/dropGroups'
import { useShipHologram } from '../components/hold/holoClient'
import { messageOf } from '../components/manifest/manifestModel'
import { useReadQueueLine } from '../components/useReadQueueLine'
import { OverlayBar } from './OverlayBar'
import { OverlayCard } from './OverlayCard'
import { CardSizes, CornerSymbol, DragHandle, OverlayMenu, usePieceSize } from './OverlayEdit'
import { barPlaces, barText, CARD_MAX, CARD_MIN, cardSlot, clampPiece, overlayScene, overlaySteps, type PieceBox } from './overlayModel'
import { STOP_ALREADY_DONE } from '@core/model/commands'
import { stopDoneCommands, stopDoneRows, stopDoneSummary } from '@core/plan/stopDone'
import { departureText, finishedAlready, openDepartures } from '../components/route/stopAdvanceModel'
import './overlay.css'

/** shown in edit mode when the PC refuses an overlay control without saying why */
export const OVERLAY_REFUSED = 'OVERLAY CONTROL REFUSED'
/** the FINISH check's footer on the overlay: the hotkeys answer it; ADJUST and SKIP are on Route and Hold */
export const FINISH_HINT = 'NEXT STEP AGAIN: DONE AS PLANNED · PREVIOUS STEP: BACK · ADJUST OR SKIP ON ROUTE'
/** a second press counts as DONE AS PLANNED only once the check has shown this long (SA-R9) */
export const FINISH_CONFIRM_MS = 1000
/** ...and no later than this: a press much later is not an answer to the check on screen (SA-R18) */
export const FINISH_CONFIRM_WINDOW_MS = 5000
/** the footer when the stop holds an estimate: it is recorded only on Route or Hold (SA-R18) */
export const FINISH_ESTIMATE_HINT = 'AN ESTIMATE (EST) IS IN IT: FINISH ON ROUTE OR HOLD · PREVIOUS STEP: BACK'

/** the runtime before the PC has sent one: as BCA starts (machine.ts OVERLAY_START), playing, hidden, no steps taken */
const PLAYING: OverlayRuntime = { mode: 'playing', hidden: true, ticks: 0 }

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

/** where each piece sits, in fractions of the display */
interface Places {
  bar: Pick<OverlaySettings['bar'], 'x' | 'y'>
  card: Pick<OverlaySettings['card'], 'x' | 'y' | 'width'>
}

/**
 * A piece being dragged or resized, drawn here instead of its saved place: while the pointer is down (`from`: where
 * the drag began), then while its save is on the way (`seq`: that save). A saved draft goes once the saved layout
 * changes (the PC's snapshot), or when its save is refused; an ack alone never drops it, the snapshot comes after.
 */
interface Draft<P> {
  place: P
  from: P
  saving: boolean
  seq: number
}
type Drafts = { [K in keyof Places]?: Draft<Places[K]> }

const samePlace = (a: object, b: object): boolean =>
  Object.entries(a).every(([k, v]) => Math.abs((v as number) - ((b as Record<string, number>)[k] ?? NaN)) < 1e-9)
const without = (d: Drafts, piece: keyof Places): Drafts => {
  const { [piece]: _, ...rest } = d
  return rest
}

function OverlayPage({ state, plan, layout }: { state: AppState; plan: PlanView; layout: OverlaySettings }): React.JSX.Element {
  const api = useBca()
  const { view, locations, ships, updateSettings, overlayMode, overlayStep, releaseHeld, setCamera, sendBatch } = api
  const runtime = api.overlay ?? PLAYING
  // the state as the latest snapshot has it, read when an ack comes back (SA-R14)
  const latest = useRef(state)
  latest.current = state
  const editing = runtime.mode === 'editing'

  const [error, setError] = useState<string | null>(null)
  /**
   * an overlay request: a refusal or a lost connection shows in edit mode, never as an unhandled rejection; a success
   * clears the error shown. Resolves whether it went through.
   */
  const settle = useCallback(
    (p: Promise<AckResult | void>): Promise<boolean> =>
      p.then(
        (r) => {
          if (r && !r.ok) {
            setError(r.error ?? OVERLAY_REFUSED)
            return false
          }
          setError(null)
          return true
        },
        (e: unknown) => {
          setError(messageOf(e))
          return false
        }
      ),
    []
  )
  const save = (overlay: OverlayPatch): Promise<boolean> => settle(updateSettings({ overlay }))

  const nameById = useMemo(() => new Map(locations.map((l) => [l.id, l.name])), [locations])
  const nameOf = useCallback((id: string): string => nameById.get(id) ?? id, [nameById])

  // the stop shown and its steps (UNLOAD, then one per destination, the one dropped last first)
  const scene = useMemo(() => overlayScene(view?.held ?? null, plan), [view?.held, plan])
  // the run's cargo marks, as the Hold screen prints them: on the box tops (held ones too) and before the step lines
  const codes = useMemo(() => commodityCodes({ contracts: state.contracts }), [state.contracts])
  const letters = useMemo(() => holdLetters(plan.stops, plan.hold.boxes, nameOf), [plan, nameOf])
  const steps = useMemo(() => overlaySteps(scene.work, letters, nameOf), [scene.work, letters, nameOf])
  // the ticks count from where they stood on the first runtime this page received (a window made again opens on step
  // 1), and again from where they stand when the stop moves to another place; a stop held or released where it is
  // keeps its step (the first automatic confirmation)
  const sceneKey = scene.locationId ?? ''
  const [anchor, setAnchor] = useState<{ key: string; base: number } | null>(() => (api.overlay ? { key: sceneKey, base: api.overlay.ticks } : null))
  if (anchor === null ? api.overlay !== null : anchor.key !== sceneKey) setAnchor({ key: sceneKey, base: runtime.ticks })
  // F7 / F8 never wrap; one press past the last step is the FINISH check of the next stop, a held stop (already
  // recorded) has none (spec stop-advance §2.6, §3.1)
  // the card is on screen: the overlay in play mode, not hidden, the card piece shown (SA-R18)
  const cardShown = !runtime.hidden && layout.card.visible && runtime.mode === 'playing'
  const canFinish = !scene.held && plan.nextStop !== null && cardShown
  const slot = cardSlot(runtime.ticks, anchor?.key === sceneKey ? anchor.base : runtime.ticks, steps.length, canFinish)
  const index = slot.index
  const finishRows = slot.finish ? stopDoneRows({ state, plan, ships }) : []
  const finishSummary = stopDoneSummary(finishRows)
  // an estimate is recorded only on Route or Hold, where ADJUST is at hand (SA-R18)
  const finishEstimated = finishRows.some((r) => r.estimated)
  const finishCard =
    slot.finish && plan.nextStop
      ? { title: `FINISH ${nameOf(plan.nextStop.locationId).toUpperCase()}?`, lines: [finishSummary.pick, finishSummary.drop], footer: finishEstimated ? FINISH_ESTIMATE_HINT : FINISH_HINT }
      : null
  // a second press counts only between FINISH_CONFIRM_MS and FINISH_CONFIRM_WINDOW_MS after the check showed (SA-R9, SA-R18)
  const finishSince = useRef<number | null>(null)
  useEffect(() => {
    finishSince.current = slot.finish ? Date.now() : null
  }, [slot.finish, sceneKey])
  const lastTicks = useRef(runtime.ticks)
  useEffect(() => {
    const moved = runtime.ticks - lastTicks.current
    lastTicks.current = runtime.ticks
    // presses while the card is not on screen never move it (SA-R18)
    if (anchor && anchor.key === sceneKey && !cardShown) return setAnchor({ key: sceneKey, base: anchor.base + moved })
    if (anchor && anchor.key === sceneKey && slot.base !== anchor.base) setAnchor({ key: sceneKey, base: slot.base })
    if (!slot.confirm || finishSince.current === null || finishEstimated) return
    const waited = Date.now() - finishSince.current
    if (waited < FINISH_CONFIRM_MS) return
    if (waited > FINISH_CONFIRM_WINDOW_MS) {
      // too late to count as an answer: the check is asked again from now
      finishSince.current = Date.now()
      return
    }
    // DONE AS PLANNED from the overlay: the next stop as planned, one STOP DONE rule (SA-R5)
    const batch = stopDoneCommands({ state, plan, ships })
    void settle(sendBatch(batch).then((r) => (r.ok || (r.error?.endsWith(STOP_ALREADY_DONE) && finishedAlready(batch, latest.current)) ? { ok: true as const } : r)))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a press is a change of the ticks
  }, [runtime.ticks])

  const places = barPlaces(state, plan, view)
  // the YOU LEFT card in short, before the bar's own text (spec §4)
  const left = openDepartures(state, plan)[0]
  const leftText = left ? `${departureText(nameOf(left.place), left.pending).title} · ${departureText(nameOf(left.place), left.pending).note} · ` : ''
  const text = leftText + barText(places.at && nameOf(places.at), places.next && nameOf(places.next))
  const readStatus = useReadQueueLine(api.readQueue)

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
  const barAt = (p: Places['bar']): Places['bar'] => {
    const b = clampPiece({ x: p.x, y: p.y, ...barSize })
    return { x: b.x, y: b.y }
  }
  const cardAt = (p: Places['card']): Places['card'] => {
    const b = clampPiece({ ...p, height: cardSize.height }, CARD_MIN, CARD_MAX)
    return { x: b.x, y: b.y, width: b.width }
  }
  // a saved draft goes once the saved layout changes: the PC's snapshot carries the place it was saved at
  const barKey = `${layout.bar.x},${layout.bar.y}`
  const cardKey = `${layout.card.x},${layout.card.y},${layout.card.width}`
  useEffect(() => setDrafts((d) => (d.bar?.saving ? without(d, 'bar') : d)), [barKey])
  useEffect(() => setDrafts((d) => (d.card?.saving ? without(d, 'card') : d)), [cardKey])
  /** the draft drawn: while held, and while saving unless the saved layout already says the same */
  const drawn = <K extends keyof Places>(piece: K, saved: Places[K]): Places[K] => {
    const d = drafts[piece] as Draft<Places[K]> | undefined
    return d && !(d.saving && samePlace(d.place, saved)) ? d.place : saved
  }
  // where each piece is drawn, always on the display
  const barPlace = barAt(drawn('bar', layout.bar))
  const cardPlace = cardAt(drawn('card', layout.card))
  const barBox: PieceBox = { ...barPlace, ...barSize }
  const cardBox: PieceBox = { ...cardPlace, height: cardSize.height }

  const saves = useRef(0)
  /**
   * A grip's handlers: the piece follows the pointer from where it was drawn when the drag began, and is saved once on
   * release (`patch`); a refused save puts it back at its saved place.
   */
  const grip = <K extends keyof Places>(piece: K, shown: Places[K], to: (from: Places[K], dx: number, dy: number) => Places[K], patch: (p: Places[K]) => OverlayPatch) => {
    const held = drafts[piece] as Draft<Places[K]> | undefined
    const from = held && !held.saving ? held.from : shown
    return {
      onMove: (dx: number, dy: number): void => setDrafts((d) => ({ ...d, [piece]: { place: to(from, dx, dy), from, saving: false, seq: 0 } })),
      onEnd: (dx: number, dy: number): void => {
        const place = to(from, dx, dy)
        const seq = ++saves.current
        setDrafts((d) => ({ ...d, [piece]: { place, from, saving: true, seq } }))
        void save(patch(place)).then((ok) => {
          if (!ok) setDrafts((d) => (d[piece]?.seq === seq ? without(d, piece) : d))
        })
      },
      onCancel: (): void => setDrafts((d) => without(d, piece))
    }
  }
  const barGrip = grip('bar', barPlace, (f, dx, dy) => barAt({ x: f.x + dx, y: f.y + dy }), (bar) => ({ bar }))
  const cardGrip = grip('card', cardPlace, (f, dx, dy) => cardAt({ ...f, x: f.x + dx, y: f.y + dy }), (c) => ({ card: { x: c.x, y: c.y } }))
  // the corner handle: the left edge stays, the width follows the pointer
  const resizeGrip = grip(
    'card',
    cardPlace,
    (f, dx) => {
      const width = Math.max(CARD_MIN, Math.min(CARD_MAX, f.width + dx))
      return cardAt({ x: f.x - f.width / 2 + width / 2, y: f.y, width })
    },
    (c) => ({ card: { x: c.x, width: c.width } })
  )

  const step = (delta: 1 | -1): void => void settle(overlayStep(delta))
  const turnCamera = (direction: CameraDirection): void => void settle(setCamera(direction))

  const shown = !runtime.hidden
  const opacity = editing ? 1 : layout.opacity
  return (
    <div className={`overlay-root ${editing ? 'editing' : 'playing'}`}>
      {shown && editing && <div className="overlay-dim" />}
      {shown && layout.bar.visible && (
        <OverlayBar
          text={text}
          status={readStatus}
          box={barBox}
          editing={editing}
          opacity={opacity}
          measure={measureBar}
          chrome={
            editing && (
              <DragHandle label="DRAG" className="overlay-drag" {...barGrip}>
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
          codes={codes}
          canvas={plan.hold.hold ? { hold: hologram.shownHold ?? plan.hold.hold, direction: view?.camera ?? null, hologram: hologram.drawn } : null}
          onStep={step}
          finish={finishCard}
          onDirection={editing ? turnCamera : undefined}
          measure={measureCard}
          chrome={
            editing && (
              <>
                <DragHandle label="DRAG" className="overlay-drag" {...cardGrip}>
                  DRAG
                </DragHandle>
                <CardSizes width={cardBox.width} onWidth={(width) => void save({ card: { width } })} />
                <DragHandle label="RESIZE" className="overlay-resize" {...resizeGrip} />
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
          onBar={(visible) => void save({ bar: { visible } })}
          onCard={(visible) => void save({ card: { visible } })}
          onHologram={(on) => void save({ hologram: on })}
          onOpacity={(o) => save({ opacity: o })}
          onNextStop={() => void settle(releaseHeld())}
          onDone={() => void settle(overlayMode('playing'))}
        />
      )}
      {shown && editing && error && (
        <p className="label amber overlay-error" role="alert">
          {error}
        </p>
      )}
      <CornerSymbol editing={editing} onClick={() => (editing ? setMenu((m) => !m) : void settle(overlayMode('editing')))} />
    </div>
  )
}
