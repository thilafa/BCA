// The zoom-level targets of the 3D route map: what the pointer means over the pick squares and
// spheres at the camera's current distance (mapLevels), the pointer intent of their cards and name hints
// (mapIntent), focus by double click or double tap, and the open card itself.
import { useThree, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { bodyCard, systemCard, type DoneText } from '../mapCards'
import { IDLE, close, deadline, hover, tap, tick, type IntentState } from '../mapIntent'
import { buildTargetTree, pickTarget, resolveSplits, sameSplits, soleStop, targetOf, type Hit, type Splits, type Target } from '../mapLevels'
import type { MapModel, V3 } from '../mapModel'
import { messageKeepOut } from '../messageKeepOut'
import { FocusGate, TAP_DRIFT_PX, isClick, nearestOnScreen, overlayPlacement, type KeepOut, type Px } from '../mapPointer'
import { BodyCard, SystemCard } from '../MapTargetCards'
import { PLANET_BONUS_PX, useScreenPx, useScreenScale, type WorldBody, type WorldMarker } from './kit'
import { MapHtml } from './MapHtml'
import { useEscClaim } from '../../../nav/escClaim'

/** what a pick square or sphere reports; `own` is the thing whose handler fired */
export interface TargetEvents {
  move: (e: ThreeEvent<PointerEvent>, own: Hit | null) => void
  out: (e: ThreeEvent<PointerEvent>) => void
  click: (e: ThreeEvent<MouseEvent>, own: Hit | null) => void
  doubleClick: (e: ThreeEvent<MouseEvent>, own: Hit | null) => void
  missed: (e?: MouseEvent) => void
}

export interface MapTargetsProps {
  model: MapModel
  bodies: WorldBody[]
  markers: WorldMarker[]
  /** the view: a new one closes the card */
  viewKey: string
  onSelectStop?: (stop: number) => void
  /** focus a planet or moon (FOCUS, a double click or a double tap) */
  onFocus: (bodyId: string) => void
  /** zoom the camera to a place (by location id), the view unchanged (a card row, §11) */
  onZoomTo?: (locationId: string) => void
  /** the tooltip of a place without a stop (by marker index); its OPEN on a done stop closes it like a card row */
  placeTooltip?: (index: number, onOpenDone: (index: number) => void) => ReactNode
  /** where the selected stop's card is anchored, if it is open */
  stopCardAt?: V3 | null
  /** the selected stop: a new selection (from the list too) closes the zoom-level card (M5) */
  selectedStop?: number | null
  /** the element the map's HTML is pinned to (the scene's own, see hold/htmlTarget) */
  htmlTarget?: RefObject<HTMLElement | null>
  /** a done stop's words by its run.stops index: its row in the place cards (past stops P10); none: no done rows */
  doneText?: DoneText
  /** OPEN on a done stop's row: the card closes and the Route list opens that stop */
  onOpenDone?: (index: number) => void
}

/** the gap (px) between a target and its card */
const CARD_GAP = 24

/** a zoom-level card this close (px) to the open stop card's anchor shares its place: it takes the other side */
const SAME_PLACE_PX = 48

const native = (e: ThreeEvent<MouseEvent | PointerEvent>): Partial<PointerEvent> => (e.nativeEvent ?? {}) as Partial<PointerEvent>

/** a ref callback keeping `target` on the element and asking for a frame to place it */
const anchorRef = (target: RefObject<HTMLDivElement | null>, invalidate: () => void) => (el: HTMLDivElement | null) => {
  target.current = el
  if (el) invalidate()
}

/**
 * The scene's one pointer model: every pick square and sphere reports here, and the target the pointer
 * means is resolved from everything under it at the current zoom levels, so overlapping pick areas
 * never fight. A mouse resting on a target shows its name after the hover intent; a click or tap opens
 * its card, and the same target again, empty map or Esc closes it. Clicks inside a card stay in the card.
 */
export function useMapTargets({ model, bodies, markers, viewKey, onSelectStop, onFocus, onZoomTo, placeTooltip, stopCardAt = null, selectedStop = null, htmlTarget, doneText, onOpenDone }: MapTargetsProps): { events: TargetEvents; card: ReactNode } {
  const camera = useThree((s) => s.camera)
  const size = useThree((s) => s.size)
  const get = useThree((s) => s.get)
  const invalidate = useThree((s) => s.invalidate)
  const toScreen = useScreenPx()
  const tree = useMemo(
    () => buildTargetTree(bodies.map((b) => ({ id: b.id, kind: b.kind, parent: b.parent, world: b.world, r: b.r })), markers.map((m) => ({ id: m.id, world: m.world, body: m.body, stop: m.stop }))),
    [bodies, markers]
  )
  const markerIds = useMemo(() => markers.map((m) => m.id), [markers])
  const stopFlags = useMemo(() => markers.map((m) => m.stop), [markers])
  // ---- the levels follow the camera on every frame (a new view starts afresh: other units)
  const splits = useRef<{ viewKey: string; value: Splits }>({ viewKey, value: new Map() })
  // ---- the open card and the hover hint; a new view closes both
  const [intent, setIntent] = useState<{ viewKey: string; state: IntentState }>({ viewKey, state: IDLE })
  const state = intent.viewKey === viewKey ? intent.state : IDLE
  const dispatch = (f: (s: IntentState) => IntentState): void =>
    setIntent((cur) => {
      const from = cur.viewKey === viewKey ? cur.state : IDLE
      const next = f(from)
      // a mouse move that changes nothing renders nothing
      return next === from && cur.viewKey === viewKey ? cur : { viewKey, state: next }
    })
  const due = deadline(state)
  useEffect(() => {
    if (due === null) return
    // the timer firing means the deadline has passed (whatever the clock says)
    const id = setTimeout(() => dispatch((s) => tick(s, Math.max(performance.now(), due))), Math.max(0, due - performance.now()))
    return () => clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one timer per deadline
  }, [due, viewKey])
  // M5: a stop selected (on the map or in the list) gets its own card; a zoom-level card would sit on it
  useEffect(() => {
    if (selectedStop !== null) dispatch(close)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new selection closes it
  }, [selectedStop])
  // ---- focus by double click or double tap
  const gate = useRef<FocusGate | null>(null)
  gate.current ??= new FocusGate(() => {})
  // a focus flies the camera to the body: the open card (anchored elsewhere, maybe off screen) closes with it
  gate.current.onFocus = (bodyId) => {
    dispatch(close)
    onFocus(bodyId)
  }

  const bodyById = useMemo(() => new Map(bodies.map((b) => [b.id, b])), [bodies])
  const hitsOf = (e: ThreeEvent<MouseEvent | PointerEvent>, own: Hit | null): Hit[] => {
    const hits: Hit[] = []
    for (const i of e.intersections ?? []) {
      const data = i.object?.userData as { markerIds?: string[]; bodyId?: string } | undefined
      if (data?.markerIds && i.instanceId !== undefined) hits.push({ marker: i.instanceId })
      else if (typeof data?.bodyId === 'string') hits.push({ body: data.bodyId })
    }
    if (hits.length === 0 && own) hits.push(own)
    return hits
  }
  const worldOf = (h: Hit): V3 | undefined => ('marker' in h ? markers[h.marker]?.world : bodyById.get(h.body)?.world)
  const pointerOf = (e: ThreeEvent<MouseEvent | PointerEvent>) => (e.pointer ? toScreen.pointer(e.pointer) : null)
  /** the target meant by a pointer at `pointer` over `hits`, at the current levels */
  const targetAt = (hits: Hit[], pointer: Px | null, cam: typeof camera): Target | null =>
    pickTarget(
      hits.flatMap((h) => {
        const target = targetOf(h, tree, splits.current.value, markerIds)
        const world = worldOf(h)
        return target && world ? [{ target, screen: toScreen(world, cam) }] : []
      }),
      pointer
    )
  /** the target the pointer means, from everything under it */
  const resolve = (e: ThreeEvent<MouseEvent | PointerEvent>, own: Hit | null): Target | null => targetAt(hitsOf(e, own), pointerOf(e), e.camera ?? camera)
  /** M1: where the mouse rests and what is under it, so a level change under a still mouse re-resolves its hint */
  const lastHover = useRef<{ hits: Hit[]; pointer: Px | null } | null>(null)
  // its hits index this view's places: a new view or snapshot waits for the next mouse move
  useEffect(() => {
    lastHover.current = null
  }, [viewKey, markers, bodies])
  /** the planet or moon under the pointer, for focus (planets win near ties) */
  const bodyUnder = (e: ThreeEvent<MouseEvent | PointerEvent>, own: Hit | null): string | null => {
    const under = hitsOf(e, own).flatMap((h) => ('body' in h && bodyById.has(h.body) ? [bodyById.get(h.body)!] : []))
    if (under.length < 2 || !e.pointer) return under[0]?.id ?? null
    const scored = under.map((b) => ({ item: b.id, screen: toScreen(b.world, e.camera ?? camera), bonusPx: b.kind === 'planet' ? PLANET_BONUS_PX : 0 }))
    return nearestOnScreen(scored, toScreen.pointer(e.pointer))
  }
  const isStop = (t: Target): boolean => t.marker !== undefined && markers[t.marker]?.stop === true
  /** a place without a stop has a card only when the screen gives one */
  const cardKey = (t: Target | null): string | null => (t === null || (t.level === 'close' && (isStop(t) || !placeTooltip)) ? null : t.key)

  // ---- the pointer cursor over a target (the canvas's own style: it wins over the controls' element)
  const canvas = useThree((s) => s.gl.domElement) as HTMLElement | undefined
  const pointing = (on: boolean): void => {
    if (canvas?.style && canvas.style.cursor !== (on ? 'pointer' : '')) canvas.style.cursor = on ? 'pointer' : ''
  }
  useEffect(() => () => void (canvas?.style && (canvas.style.cursor = '')), [canvas])

  /** the native click a target handled: the empty-map closer leaves it alone */
  const claimed = useRef<Event | null>(null)
  const claim = (e: ThreeEvent<MouseEvent>): void => {
    if (e.nativeEvent) claimed.current = e.nativeEvent
  }

  const events: TargetEvents = {
    move: (e, own) => {
      // a finger has no hover: it taps
      if (native(e).pointerType !== 'mouse') return
      lastHover.current = { hits: hitsOf(e, own), pointer: pointerOf(e) }
      const target = resolve(e, own)
      pointing(target !== null)
      const key = cardKey(target)
      dispatch((s) => hover(s, key, performance.now()))
    },
    out: (e) => {
      if (native(e).pointerType !== 'mouse') return
      lastHover.current = null
      pointing(false)
      dispatch((s) => hover(s, null, performance.now()))
    },
    click: (e, own) => {
      claim(e)
      const n = native(e)
      if (!isClick(e.delta, n.pointerType)) return
      const body = bodyUnder(e, own)
      // a double tap focuses (and closes the card): its second tap opens no card again
      const focused = n.pointerType === 'touch' && body !== null && gate.current!.tap({ id: body, t: n.timeStamp ?? performance.now(), x: n.clientX ?? 0, y: n.clientY ?? 0 })
      const select = (marker: number): void => {
        e.stopPropagation()
        dispatch(close)
        onSelectStop?.(markers[marker]!.stopNumbers[0]!)
      }
      // I1: one stop under the pointer is selected at once, at any level (the list follows the map)
      const sole = soleStop(hitsOf(e, own), stopFlags)
      if (sole !== null) return select(sole)
      const target = resolve(e, own)
      if (target === null) return
      // one handler per click: the other pick objects under the pointer have nothing to add
      e.stopPropagation()
      // several stops close up are each their own place: the nearest is meant (a level card chooses farther out)
      if (target.level === 'close' && isStop(target)) return select(target.marker!)
      if (focused) return
      const key = cardKey(target)
      // the second click of a double click leaves the card it opened (the dblclick that follows focuses)
      dispatch((s) => tap(s, key, n.timeStamp ?? performance.now(), (n.detail ?? 0) >= 2))
    },
    doubleClick: (e, own) => {
      claim(e)
      e.stopPropagation()
      const body = bodyUnder(e, own)
      if (body !== null) gate.current!.doubleClick(body, native(e).timeStamp ?? performance.now())
    },
    missed: (e) => {
      // R3F also reports a miss to every other pick object when one is clicked (before that one's own
      // click): a click that pressed on a target is never empty map
      const internal = get().internal as { initialClick?: [number, number]; initialHits?: unknown[] } | undefined
      if ((internal?.initialHits?.length ?? 0) > 0) return
      // a pan that ends off every target is no tap elsewhere
      const from = internal?.initialClick
      if (e && from && Math.hypot(e.offsetX - from[0], e.offsetY - from[1]) > TAP_DRIFT_PX) return
      dispatch(close)
    }
  }

  // ---- M2: a tap on empty map closes the card. R3F reports a miss only within 2 px of the press, and a
  // finger on a tablet drifts more: the press and click on the map decide, within TAP_DRIFT_PX. Listened to
  // on the wrapper, which sees a click after R3F's own listener (on its div inside it), so a click a target
  // claimed is known by then: a click on the open card's target closes it once, never closes and reopens it.
  useEffect(() => {
    const host = htmlTarget?.current
    if (!canvas || !host || typeof host.addEventListener !== 'function') return
    // the canvas, or R3F's elements around it (a captured pointer's click goes to them); never a card
    const onMap = (t: EventTarget | null): boolean => t instanceof Node && t.contains(canvas)
    let down: { x: number; y: number } | null = null
    const onDown = (e: PointerEvent): void => {
      down = onMap(e.target) ? { x: e.clientX, y: e.clientY } : null
    }
    const onClick = (e: MouseEvent): void => {
      const from = down
      down = null
      if (!onMap(e.target) || claimed.current === e) return
      if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > TAP_DRIFT_PX) return
      dispatch(close)
    }
    host.addEventListener('pointerdown', onDown)
    host.addEventListener('click', onClick)
    return () => {
      host.removeEventListener('pointerdown', onDown)
      host.removeEventListener('click', onClick)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dispatch reads the view at call time
  }, [canvas, viewKey, htmlTarget])

  // ---- Esc closes the open card (a key already used, e.g. by a field, is left alone)
  const isOpen = state.open !== null
  // the BCA menu leaves the Esc to the open card
  useEscClaim(isOpen)
  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.defaultPrevented) dispatch(close)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dispatch reads the view at call time
  }, [isOpen, viewKey])

  // ---- the open card and the hover hint, beside their targets and inside the canvas
  const anchorEl = useRef<HTMLDivElement | null>(null)
  const hintEl = useRef<HTMLDivElement | null>(null)
  const open = state.open
  const opened = useMemo((): { world: V3; content: 'system' | 'body' | 'place'; id: string } | null => {
    if (open === null) return null
    const id = open.slice(2)
    if (open.startsWith('s:') || open.startsWith('b:')) {
      const b = bodyById.get(id)
      return b ? { world: b.world, content: open.startsWith('s:') ? 'system' : 'body', id } : null
    }
    const i = markers.findIndex((m) => m.id === id)
    return i >= 0 && !markers[i]!.stop ? { world: markers[i]!.world, content: 'place', id: String(i) } : null
  }, [open, bodyById, markers])
  // the hint names its target (a planet system by its planet); none for the target whose card is open
  const hintKey = state.hint !== null && state.hint !== open ? state.hint : null
  const hinted = useMemo((): { world: V3; name: string } | null => {
    if (hintKey === null) return null
    const id = hintKey.slice(2)
    if (hintKey.startsWith('s:') || hintKey.startsWith('b:')) {
      const b = bodyById.get(id)
      return b ? { world: b.world, name: b.name } : null
    }
    const m = markers.find((x) => x.id === id)
    return m ? { world: m.world, name: m.name } : null
  }, [hintKey, bodyById, markers])
  /** keeps an anchor beside `world` and inside the canvas */
  const place = (el: HTMLElement | null, world: V3 | undefined, keepOut: KeepOut | null): void => {
    if (!el || !world) return
    const at = toScreen(world, camera)
    const placement = overlayPlacement(at, { w: el.offsetWidth, h: el.offsetHeight }, size, CARD_GAP, undefined, keepOut)
    // beside the open stop card at (about) the same place it takes the card's other side (M5: a station a
    // pixel off its planet counts as the same place)
    const near = stopCardAt ? Math.hypot(...(toScreen(stopCardAt, camera).map((v, k) => v - at[k]!) as [number, number])) < SAME_PLACE_PX : false
    const stopCard = near ? htmlTarget?.current?.querySelector<HTMLElement>('.map-card-anchor') : null
    const side = stopCard ? (stopCard.dataset.side === 'left' ? 'right' : 'left') : placement.side
    if (el.dataset.side !== side) el.dataset.side = side
    el.style.setProperty('--dy', `${placement.dy}px`)
  }
  useScreenScale((perPx) => {
    const prev = splits.current
    const value = resolveSplits(tree, perPx, prev.viewKey === viewKey ? prev.value : new Map())
    splits.current = { viewKey, value }
    // M1: the levels changed under a still mouse (a wheel zoom to the cursor): what it rests on is resolved again
    const rest = lastHover.current
    if (rest && prev.viewKey === viewKey && !sameSplits(prev.value, value)) {
      const key = cardKey(targetAt(rest.hits, rest.pointer, camera))
      dispatch((s) => hover(s, key, performance.now()))
    }
    // the message stack is read once, before either placement writes a style (no forced layout between them)
    const keepOut = (anchorEl.current && opened) || (hintEl.current && hinted) ? messageKeepOut(canvas) : null
    place(anchorEl.current, opened?.world, keepOut)
    place(hintEl.current, hinted?.world, keepOut)
  })

  const actions = {
    onFocus: (bodyId: string) => onFocus(bodyId),
    onZoomTo: (locationId: string) => onZoomTo?.(locationId),
    onSelectStop: (stop: number) => {
      dispatch(close)
      onSelectStop?.(stop)
    },
    onOpenDone: (index: number) => {
      dispatch(close)
      onOpenDone?.(index)
    }
  }
  // done rows only where OPEN leads somewhere
  const words = onOpenDone ? doneText : undefined
  let content: ReactNode = null
  if (opened?.content === 'system') {
    const c = systemCard(model, opened.id, words)
    content = c && <SystemCard card={c} {...actions} />
  } else if (opened?.content === 'body') {
    const c = bodyCard(model, opened.id, words)
    content = c && <BodyCard card={c} {...actions} />
  } else if (opened?.content === 'place') content = placeTooltip?.(Number(opened.id), actions.onOpenDone) ?? null
  // a new anchor is placed on the next frame (the loop renders on demand)
  const anchor = useMemo(() => anchorRef(anchorEl, invalidate), [invalidate])
  const hintAnchor = useMemo(() => anchorRef(hintEl, invalidate), [invalidate])
  const card = (
    <>
      {opened && content ? (
        <MapHtml key={`target:${open}`} position={opened.world} zIndexRange={[45, 30]}>
          <div
            className="map-target-anchor"
            ref={anchor}
            // a press or click in the card stays in the card
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            {content}
          </div>
        </MapHtml>
      ) : null}
      {hinted ? (
        <MapHtml key={`hint:${hintKey}`} position={hinted.world} zIndexRange={[44, 30]}>
          <div className="map-hint-anchor" ref={hintAnchor}>
            <span className="map-tooltip map-hover-hint">{hinted.name.toUpperCase()}</span>
          </div>
        </MapHtml>
      ) : null}
    </>
  )
  return { events, card }
}
