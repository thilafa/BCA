// The zoom-level targets of the 3D route map: what the pointer means over the pick squares and
// spheres at the camera's current distance (mapLevels), the hover intent of their cards (mapIntent),
// focus by double click or double tap, and the open card itself.
import { useThree, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { bodyCard, systemCard } from '../mapCards'
import { IDLE, deadline, enterCard, hover, leaveCard, tap, tick, type IntentState } from '../mapIntent'
import { buildTargetTree, pickTarget, resolveSplits, targetOf, type Hit, type Splits, type Target } from '../mapLevels'
import type { MapModel, V3 } from '../mapModel'
import { FocusGate, TAP_SLOP, isClick, nearestOnScreen, overlayPlacement } from '../mapPointer'
import { BodyCard, SystemCard } from '../MapTargetCards'
import { PLANET_BONUS_PX, useScreenPx, useScreenScale, type WorldBody, type WorldMarker } from './kit'
import { MapHtml } from './MapHtml'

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
  /** the tooltip of a place without a stop (by marker index) */
  placeTooltip?: (index: number) => ReactNode
  /** where the selected stop's card is anchored, if it is open */
  stopCardAt?: V3 | null
  /** the element the map's HTML is pinned to (the scene's own, see hold/htmlTarget) */
  htmlTarget?: RefObject<HTMLElement | null>
}

/** the gap (px) between a target and its card */
const CARD_GAP = 24

const sameWorld = (a: V3, b: V3): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2]

const native = (e: ThreeEvent<MouseEvent | PointerEvent>): Partial<PointerEvent> => (e.nativeEvent ?? {}) as Partial<PointerEvent>

/**
 * The scene's one pointer model: every pick square and sphere reports here, and the target the pointer
 * means is resolved from everything under it at the current zoom levels, so overlapping pick areas
 * never fight. A mouse resting on a target opens its card after the hover intent; a tap or click opens
 * and pins it; a tap on nothing closes it. Clicks inside a card stay in the card.
 */
export function useMapTargets({ model, bodies, markers, viewKey, onSelectStop, onFocus, placeTooltip, stopCardAt = null, htmlTarget }: MapTargetsProps): { events: TargetEvents; card: ReactNode } {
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
  // ---- the levels follow the camera on every frame (a new view starts afresh: other units)
  const splits = useRef<{ viewKey: string; value: Splits }>({ viewKey, value: new Map() })
  // ---- the card's hover intent; a new view closes it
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
  // ---- focus by double click or double tap
  const gate = useRef<FocusGate | null>(null)
  gate.current ??= new FocusGate(() => {})
  gate.current.onFocus = onFocus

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
  /** the target the pointer means, from everything under it */
  const resolve = (e: ThreeEvent<MouseEvent | PointerEvent>, own: Hit | null): Target | null => {
    const cands = hitsOf(e, own).flatMap((h) => {
      const target = targetOf(h, tree, splits.current.value, markerIds)
      const world = worldOf(h)
      return target && world ? [{ target, screen: toScreen(world, e.camera ?? camera) }] : []
    })
    return pickTarget(cands, pointerOf(e))
  }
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

  const events: TargetEvents = {
    move: (e, own) => {
      // a finger has no hover: it taps
      if (native(e).pointerType !== 'mouse') return
      const key = cardKey(resolve(e, own))
      dispatch((s) => hover(s, key, performance.now()))
    },
    out: (e) => {
      if (native(e).pointerType !== 'mouse') return
      dispatch((s) => hover(s, null, performance.now()))
    },
    click: (e, own) => {
      const n = native(e)
      if (!isClick(e.delta, n.pointerType)) return
      const target = resolve(e, own)
      const body = bodyUnder(e, own)
      if (n.pointerType === 'touch' && body !== null) gate.current!.tap({ id: body, t: n.timeStamp ?? performance.now(), x: n.clientX ?? 0, y: n.clientY ?? 0 })
      if (target === null) return
      // one handler per click: the other pick objects under the pointer have nothing to add
      e.stopPropagation()
      if (target.level === 'close' && isStop(target)) {
        dispatch(() => tap(IDLE, null))
        onSelectStop?.(markers[target.marker!]!.stopNumbers[0]!)
        return
      }
      const key = cardKey(target)
      dispatch((s) => tap(s, key))
    },
    doubleClick: (e, own) => {
      e.stopPropagation()
      const body = bodyUnder(e, own)
      if (body !== null) gate.current!.doubleClick(body, native(e).timeStamp ?? performance.now())
    },
    missed: (e) => {
      // a pan that ends off every target is no tap elsewhere
      const from = get().internal?.initialClick
      if (e && from && Math.hypot(e.offsetX - from[0], e.offsetY - from[1]) > TAP_SLOP) return
      dispatch((s) => (s.open === null ? s : tap(s, null)))
    }
  }

  // ---- the open card, beside its target and inside the canvas
  const anchorEl = useRef<HTMLDivElement | null>(null)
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
  useScreenScale((perPx) => {
    splits.current = { viewKey, value: resolveSplits(tree, perPx, splits.current.viewKey === viewKey ? splits.current.value : new Map()) }
    const el = anchorEl.current
    if (!el || !opened) return
    const placement = overlayPlacement(toScreen(opened.world, camera), { w: el.offsetWidth, h: el.offsetHeight }, size, CARD_GAP)
    // beside the open stop card at the same place (a body carrying the stop) it takes the card's other side
    const stopCard = stopCardAt && sameWorld(stopCardAt, opened.world) ? htmlTarget?.current?.querySelector<HTMLElement>('.map-card-anchor') : null
    const side = stopCard ? (stopCard.dataset.side === 'left' ? 'right' : 'left') : placement.side
    if (el.dataset.side !== side) el.dataset.side = side
    el.style.setProperty('--dy', `${placement.dy}px`)
  })

  const actions = {
    onFocus: (bodyId: string) => onFocus(bodyId),
    onSelectStop: (stop: number) => {
      dispatch(() => tap(IDLE, null))
      onSelectStop?.(stop)
    }
  }
  let content: ReactNode = null
  if (opened?.content === 'system') {
    const c = systemCard(model, opened.id)
    content = c && <SystemCard card={c} {...actions} />
  } else if (opened?.content === 'body') {
    const c = bodyCard(model, opened.id)
    content = c && <BodyCard card={c} {...actions} />
  } else if (opened?.content === 'place') content = placeTooltip?.(Number(opened.id)) ?? null
  const anchor = useMemo(
    () => (el: HTMLDivElement | null) => {
      anchorEl.current = el
      if (el) invalidate()
    },
    [invalidate]
  )
  const card =
    opened && content ? (
      <MapHtml key={`target:${open}`} position={opened.world} zIndexRange={[45, 30]}>
        <div
          className="map-target-anchor"
          ref={anchor}
          onPointerEnter={() => dispatch(enterCard)}
          onPointerLeave={(e) => e.pointerType === 'mouse' && dispatch((s) => leaveCard(s, performance.now()))}
          // a press or click in the card stays in the card
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {content}
        </div>
      </MapHtml>
    ) : null
  return { events, card }
}
