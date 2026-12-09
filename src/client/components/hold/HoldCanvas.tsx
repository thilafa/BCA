import { OrbitControls } from '@react-three/drei'
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber'
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { BackSide, BoxGeometry, EdgesGeometry, Matrix4, Vector3, type Camera, type Group, type PerspectiveCamera, type Ray } from 'three'
import { bayCtx } from '@core/hold/frame'
import { CELL_METRES, HOLO_SOURCE_ESTIMATE, HOLO_UNAVAILABLE, type HoloEntry, type HoloModelTransform } from '@core/hold/holoCalibration'
import { isSupported } from '@core/hold/support'
import { OFFGRID_BAY, type Bay, type BoxPlacement, type HoldBox, type ShipHold } from '@core/hold/types'
import { codeOf, UNKNOWN_MARK } from '@core/model/commodityCodes'
import { normalizeDirection, sameDirection, type CameraDirection } from '@shared/camera'
import { BayShell } from './BayShell'
import { HoldMarks } from './HoldMarks'
import { holdCompass } from './holdCompass'
import { BoxMesh } from './BoxMesh'
import { boxColorIndex, type ColorBy } from './colorBy'
import { HoldHtml } from './HoldHtml'
import { HtmlTarget } from './htmlTarget'
import { useEscClaim } from '../../nav/escClaim'
import { estimateHoloEntry } from './holoEstimate'
import { holoLayout, hullCorners, padTransform } from './holoLayout'
import { cloneHull, useHoloHull, type HoloStatus, type LoadedHull } from './holoHull'
import {
  bayTransform,
  boxFill,
  boxWorldPosition,
  brightFill,
  cameraClip,
  cameraFrame,
  fitCamera,
  rigBounds,
  insetView,
  FIT_MARGIN,
  COCKPIT_FIT_MARGIN,
  dimmedFill,
  noRaycast,
  offGridPad,
  rayHitInBay,
  type BayHit,
  type PlacedBays,
  snapNear,
  type Occupied,
  type HoldCameraView,
  type SnapResult,
  type Vec3
} from './holdGeometry'

const FOV = 45
const CYAN = '#4fd1d9'
const RED = '#e5484d'
const GHOST_GAP = 0.06
const DEG = Math.PI / 180
/** the pad's outline stands this far (cells) clear of its boxes */
const PAD_MARGIN = 0.6

/** no marks given (the calibration tool draws no boxes) */
const NO_CODES: ReadonlyMap<string, string> = new Map()
/** no commodity colours given: COLOR BY · CARGO paints every box steel */
const NO_COLORS: ReadonlyMap<string, number> = new Map()

export interface HoldCanvasProps {
  hold: ShipHold
  placements: BoxPlacement[]
  boxes: HoldBox[]
  /** the run's cargo marks (commodityCodes): each box wears its commodity's on its top and four sides; `??` without one */
  codes?: ReadonlyMap<string, string>
  /** what a box's colour means (COLOR BY); 'location' when absent: the overlay card and the calibration tool */
  colorBy?: ColorBy
  /** commodityColors(codes): the commodity colours COLOR BY · CARGO paints with */
  cargoColors?: ReadonlyMap<string, number>
  /** the boxes in play at the stop, box id -> its badge (the pull order; empty: none): outlined, never dimmed */
  highlight: Record<string, string>
  /** draw every non-highlighted box 30 % dimmer (70 % opacity), its color mixed toward steel */
  dimOthers: boolean
  /** the box picked in a list: cyan outline, never dimmed */
  selected?: string | null
  /** boxes hovered or pinned in a list or the destination legend: a lighter tint and an outline */
  bright?: readonly string[]
  /** something is pinned: every box not bright turns to x-ray (the box being moved never does) */
  fadeOthers?: boolean
  /** told when a mouse drag starts and ends (the lists ignore hovers meanwhile) */
  onDragging?: (dragging: boolean) => void
  view: HoldCameraView
  /** the shared camera direction; when set it wins over `view` */
  direction?: CameraDirection | null
  /** the owner finished orbiting: the direction the camera now looks from */
  onDirection?: (direction: CameraDirection) => void
  /** enables moving boxes (mouse drag, touch tap-tap); called with the new placement on a legal spot */
  onMoveBox?: (placement: BoxPlacement) => void
  /** the boxes that can be moved; every box on a bay when absent */
  movable?: readonly string[]
  /**
   * a tap or click on a box that is not a drag: its id; a tap or click on no box: null. Absent: boxes take no
   * pointer beyond moving (the calibration tool, the overlay card)
   */
  onPickBox?: (boxId: string | null) => void
  /**
   * Hold cockpit: the height (px) of the overlay band floating over the canvas top (the toolbar and its lines). The
   * hold is framed in the part below it (CameraRig); absent (the held view, the calibration tool), the whole canvas
   */
  insetTop?: number
  /**
   * per box on view, the index of the stop it leaves at (Infinity: never). When given, a box rests only
   * on carriers listed here that stay aboard at least as long as it does: the planner's rule for a pin
   */
  stays?: Readonly<Record<string, number>>
  /** boxes aboard off the grid (bay OFFGRID_BAY, x = pad slot): drawn on the OFF-GRID pad beside the bays */
  offGrid?: BoxPlacement[]
  /**
   * the ship's hologram calibration (HOLOGRAM ON and the ship calibrated): the main grids at their placements inside
   * the ship's model, loaded without holding up the hold. Absent, or the model unavailable: today's view
   */
  hologram?: HoloEntry | null
  /** told how the hologram is doing (off, loading, ready, unavailable) */
  onHologram?: (status: HoloStatus) => void
  /** told the entry an estimate seed (HoloEntry.seed) became once the model loaded: the calibration tool starts there */
  onHologramEntry?: (entry: HoloEntry) => void
  /** a grid drawn in cyan: the calibration tool's selection */
  selectedBay?: string | null
}

/**
 * What HoldScene draws of the hologram: the grids' scene transforms (none for a ship without grid data: today's
 * layout stays, the hull behind it as a background) and, once loaded, the hull.
 */
export interface HoloSceneData {
  placed?: PlacedBays
  hull: LoadedHull | null
  model: HoloModelTransform
}

/** The hull behind the grids: metres to cells, then the model's own transform (scaled, turned, moved). */
function HoloHull({ hull, model }: { hull: LoadedHull; model: HoloModelTransform }): React.JSX.Element {
  const object = useMemo(() => cloneHull(hull), [hull])
  return (
    <group name="holo-hull" scale={1 / CELL_METRES}>
      <group position={model.offset} rotation={[model.rotation[0] * DEG, model.rotation[1] * DEG, model.rotation[2] * DEG]} scale={model.scale}>
        <primitive object={object} />
      </group>
    </group>
  )
}

/** The OFF-GRID pad: a red outline beside the bays, its boxes drawn as on a bay (never dragged). */
function OffGridPadView({ pad, allBays, anchored, placed, children }: { pad: Bay; allBays: Bay[]; anchored: boolean; placed?: PlacedBays; children: React.ReactNode }): React.JSX.Element {
  const { position, rotation } = bayTransform(pad, anchored, allBays, placed)
  const edges = useMemo(() => {
    const box = new BoxGeometry(pad.w + PAD_MARGIN, pad.h, pad.l + PAD_MARGIN)
    const lines = new EdgesGeometry(box)
    box.dispose()
    return lines
  }, [pad.w, pad.h, pad.l])
  useEffect(() => () => edges.dispose(), [edges])
  return (
    <group position={position} rotation={rotation} name="offgrid-pad">
      <lineSegments geometry={edges} name="offgrid-outline" raycast={noRaycast}>
        <lineBasicMaterial color={RED} />
      </lineSegments>
      <HoldHtml position={[0, pad.h / 2 + 0.6, 0]} center zIndexRange={[10, 0]}>
        <span className="hold-offgrid-label">OFF-GRID</span>
      </HoldHtml>
      {children}
    </group>
  )
}

/** How a box is being moved: held under the mouse (`drag`), or selected by a tap and waiting for a tap on its new spot (`tap`). */
interface Move {
  boxId: string
  mode: 'drag' | 'tap'
  /** pointer that started a drag: a second finger (the ROTATE button) must not end it */
  pointerId: number | null
  /** orientation the box had when picked up */
  turned: boolean
}

/** a release this close (px) to its press is a tap; a finger that moves further turns the view */
const TAP_SLOP = 10

/** shown while the box being moved carries another: it cannot go anywhere until the top box moves */
export const CARRIER_NOTE = 'NOTHING CAN REST ON AIR — MOVE THE TOP BOX FIRST'

/** another box rests on `boxId`: taking it away leaves that box unsupported */
function carriesOthers(bays: Bay[], placements: BoxPlacement[], boxId: string): boolean {
  const without = placements.filter((p) => p.boxId !== boxId)
  return without.some((q) => {
    const bay = bays.find((b) => b.id === q.bayId)
    return bay !== undefined && isSupported(bay, q, placements) && !isSupported(bay, q, without)
  })
}

/** two spots that are the same place, the same way round */
const samePlace = (a: BoxPlacement, b: BoxPlacement): boolean =>
  (['bayId', 'x', 'y', 'z', 'w', 'l', 'h', 'rotated'] as const).every((k) => a[k] === b[k])

/** two ghosts that draw the same */
const sameSnap = (a: SnapResult, b: SnapResult): boolean => a.legal === b.legal && samePlace(a.placement, b.placement)

/** what HoldScene reads off a pointer event (R3F copies the DOM event's fields; tests pass them plainly) */
interface PointerFields {
  pointerType?: string
  clientX?: number
  clientY?: number
  nativeEvent?: { pointerType?: string; clientX?: number; clientY?: number; pointerId?: number }
}
const isTouch = (e: PointerFields): boolean => (e.pointerType ?? e.nativeEvent?.pointerType) === 'touch'
const screenAt = (e: PointerFields): { x: number; y: number } => ({ x: e.clientX ?? e.nativeEvent?.clientX ?? 0, y: e.clientY ?? e.nativeEvent?.clientY ?? 0 })

interface OrbitHandle {
  target: Vector3
  maxDistance: number
  update: () => void
}

/** the direction the camera looks from (toward the camera): off the orbit target, else off its own facing */
function lookingFrom(camera: Camera, controls: OrbitHandle | null): CameraDirection | null {
  if (controls) return normalizeDirection(camera.position.clone().sub(controls.target).toArray())
  const facing = camera.getWorldDirection(new Vector3())
  return normalizeDirection([-facing.x, -facing.y, -facing.z])
}

/** set when the owner starts an orbit, zoom or pan (the orbit controls' start); cleared by each frame */
export interface TouchedRef {
  current: boolean
}

interface CameraRigProps {
  view: HoldCameraView
  /** the shared direction: framed instead of the preset's */
  direction?: CameraDirection | null
  /** the ship's name: another ship is framed even when its bays share ids with this one's (HWC-R8) */
  ship: string
  bays: Bay[]
  anchored: boolean
  placed?: PlacedBays
  /** the hologram's hull corners (scene cells) while it is shown: kept inside the clip planes, not framed (the view frames the cargo) */
  hull?: Vec3[]
  /** the FRONT and RAMP marks' corners (scene cells): framed with the bays */
  marks?: Vec3[]
  /** the owner moved the camera since the last frame: a canvas resize then keeps it (HWC-R7) */
  touched?: TouchedRef
  /**
   * Hold cockpit: the height (px) of the band the toolbar floats over at the canvas top. Given, the hold is framed in
   * the part below it with COCKPIT_FIT_MARGIN (insetView); absent, the whole canvas with FIT_MARGIN, as before
   */
  insetTop?: number
}

/**
 * Camera preset or shared direction: frames the whole hold when the direction (the shared one, else the preset's), the
 * ship (its name, its bays' ids and sizes) or the hologram's arrival change, and once the orbit controls arrive (first
 * open); never on a new array of the same bays, a grid nudged by the calibration tool, a box move, a selection or the
 * OFF-GRID pad coming or going (HWC-R4/R5/R8). A canvas resize (a window resized, a tablet turned) frames again only
 * while the owner has not orbited, zoomed or panned since the last frame; after that it keeps the camera and only the
 * aspect follows (HWC-R7). A new shared direction alone is not framed when the camera already looks from within 1 degree
 * of it: the owner's own orbit coming back keeps its zoom and pan. The cockpit's top band (insetTop) changing counts as
 * a resize: framed again only while untouched; touched, the view keeps the band it was framed for.
 */
function CameraRig({ view, direction, ship, bays, anchored, placed, hull, marks, touched: touchedProp, insetTop }: CameraRigProps): null {
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls) as OrbitHandle | null
  const size = useThree((s) => s.size)
  const ownTouched = useRef(false)
  const touched = touchedProp ?? ownTouched
  // as a unit vector off the vertical: compared by angle, and fitCamera cannot look straight down
  const shared = direction ? normalizeDirection(direction) : null
  const inset = insetTop === undefined ? null : Math.max(0, Math.round(insetTop))
  const latest = useRef({ bays, anchored, placed, hull, marks, width: 1, height: 1, inset, view, shared })
  latest.current = { bays, anchored, placed, hull, marks, width: size.width, height: size.height, inset, view, shared }
  // the ship and its own bays by id and size (not position: the calibration tool nudges those); the OFF-GRID pad comes
  // and goes with box moves (HWC-R5)
  const shipBays = bays
    .filter((b) => b.id !== OFFGRID_BAY)
    .map((b) => b.id + ':' + b.w + 'x' + b.l + 'x' + b.h)
    .join('|')
  const holdKey = ship + '#' + shipBays + (placed ? ':holo' : '') + (hull ? ':hull' : '')
  const ready = controls !== null
  const sharedKey = shared ? shared.join(',') : ''
  // the canvas size (and cockpit band) of the last frame: a resize frames again only while the owner has not touched
  // the camera since
  const framedSize = useRef('')
  const sizeKey = size.width + 'x' + size.height + '|' + (inset ?? '')
  // the band (px) the projection is shifted for: kept through a resize once the owner has touched the camera
  const framedInset = useRef(0)
  /** the projection shifted down by half the band, so the frame sits in the middle of the free part (or not shifted) */
  const applyOffset = (): void => {
    const cam = camera as PerspectiveCamera
    if (typeof cam.setViewOffset !== 'function') return
    const { width, height } = latest.current
    if (framedInset.current > 0) cam.setViewOffset(width, height, 0, insetView(FOV, width, height, framedInset.current).offsetY, width, height)
    else cam.clearViewOffset()
  }
  const frame = (): void => {
    const { bays: now, anchored: fixed, placed: at, hull: shell, marks: extra, width, height, inset: band, view: preset, shared: from } = latest.current
    // framed on the cargo (bays and marks), clipped around the hull too: the hull may bleed out of the view, never be cut
    const bounds = rigBounds(now, fixed, at, shell, extra)
    // the cockpit frames in the part below its toolbar band, with a wider margin
    const fit = band === null ? { fovDeg: FOV, aspect: width / Math.max(1, height) } : insetView(FOV, width, height, band)
    const margin = band === null ? FIT_MARGIN : COCKPIT_FIT_MARGIN
    const f = from ? fitCamera(from, bounds.fit, fit.fovDeg, fit.aspect, margin) : cameraFrame(preset, bounds.fit, fit.fovDeg, fit.aspect, margin)
    const clip = cameraClip(f, bounds.clip)
    camera.position.set(...f.position)
    camera.near = clip.near
    camera.far = clip.far
    framedInset.current = band ?? 0
    applyOffset()
    camera.updateProjectionMatrix()
    if (controls) {
      controls.maxDistance = clip.maxDistance
      controls.target.set(...f.target)
      controls.update()
    } else {
      camera.lookAt(...f.target)
    }
    touched.current = false
    framedSize.current = sizeKey
  }
  // what else framed the hold last time: when only the shared direction changed, its echo may be skipped
  const framedFor = useRef<{ others: string; view: HoldCameraView; shared: boolean } | null>(null)
  useEffect(() => {
    const others = holdKey + '|' + ready
    const last = framedFor.current
    // the preset counts only while no direction is shared, before and now: the first shared direction (null before,
    // the owner's first orbit coming back) is a direction change alone
    const onlyDirection = last !== null && last.others === others && (last.view === view || last.shared || shared !== null)
    framedFor.current = { others, view, shared: shared !== null }
    if (onlyDirection && shared) {
      const now = lookingFrom(camera, controls)
      if (now && sameDirection(now, shared)) return
    }
    frame()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberately only on direction / preset / hold / controls arrival
  }, [camera, view, sharedKey, holdKey, ready])
  useEffect(() => {
    if (framedSize.current === '' || framedSize.current === sizeKey) return
    // the owner's orbit, zoom or pan since the last frame stays: R3F has already fitted the aspect; the projection keeps
    // the band it was framed for, at the new size
    if (touched.current) {
      framedSize.current = sizeKey
      applyOffset()
      camera.updateProjectionMatrix()
      return
    }
    frame()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a real canvas size (or cockpit band) change
  }, [sizeKey])
  return null
}

export interface HoldSceneProps extends HoldCanvasProps {
  /** asks for the held box turned 90 degrees from how it was picked up (ROTATE button, R key, right-click) */
  flip?: boolean
  /** lets the controls be switched off the instant a mouse drag starts (a tap selection keeps them) */
  onDragChange?: (dragging: boolean) => void
  /** told when a box starts or stops being moved (a drag, or a box selected by touch): the ROTATE control shows meanwhile */
  onMoving?: (moving: boolean) => void
  /** the element every HTML label attaches to (see htmlTarget); the canvas wrapper */
  htmlTarget?: RefObject<HTMLElement | null>
  /** a line to show over the hold while a move is refused (CARRIER_NOTE), null once the move ends */
  onNote?: (note: string | null) => void
  /** the ship hologram: grids at their calibrated placements, the hull behind them */
  holo?: HoloSceneData
  /** the canvas's onPointerMissed calls through this (a click or tap that hit no box): set while onPickBox is */
  pointerMissed?: { current: ((e: MouseEvent) => void) | null }
  /** the owner orbited, zoomed or panned since the last frame (HoldCanvas sets it on the orbit controls' start) */
  touched?: TouchedRef
}

/** Plane size [w, h] before it is turned to lie across the bay's up axis. */
const planeSize = (bay: Bay, up: 'x' | 'y' | 'z'): [number, number] =>
  up === 'y' ? [bay.w, bay.l] : up === 'x' ? [bay.l, bay.h] : [bay.w, bay.h]

/**
 * Everything inside the canvas: bays, boxes, a target plane per loadable bay and the ghost. A box is
 * moved with the mouse by dragging it, or on a touch screen by tapping it and then its new spot.
 */
export function HoldScene({
  hold,
  placements,
  boxes,
  highlight,
  dimOthers,
  selected = null,
  bright,
  fadeOthers = false,
  codes = NO_CODES,
  colorBy = 'location',
  cargoColors = NO_COLORS,
  view,
  direction,
  onMoveBox,
  offGrid,
  movable,
  stays,
  flip = false,
  onDragChange,
  onMoving,
  htmlTarget,
  onNote,
  holo,
  selectedBay = null,
  onPickBox,
  pointerMissed,
  touched,
  insetTop
}: HoldSceneProps): React.JSX.Element {
  const [move, setMove] = useState<Move | null>(null)
  const [ghost, setGhost] = useState<SnapResult | null>(null)
  const ghostRef = useRef<SnapResult | null>(null)
  const moveRef = useRef<Move | null>(null)
  const lastHit = useRef<BayHit | null>(null)
  // where the latest press went down on screen: a release near it is a tap
  const downAt = useRef<{ x: number; y: number } | null>(null)
  // where the mouse press that started a drag went down: a release near it is a click (a pick), not a move
  const dragFrom = useRef<{ x: number; y: number } | null>(null)
  // the latest press anywhere, and whether a move was under way then: the canvas's miss is a tap on no box
  const lastPress = useRef<{ x: number; y: number; moving: boolean } | null>(null)
  // the box a finger's tap last picked: only a second tap on it, with nothing changed since, selects it for a move
  // (LCC-R25). Any move's end and any change of the isolate the canvas did not cause start it over
  const lastTapped = useRef<string | null>(null)
  // a pick was just reported: the isolate change it brings (the screen pins its group) is the canvas's own
  const pickPending = useRef(false)
  // read through refs: a new callback or placements array each render must not re-add the window listeners mid-drag
  const pickRef = useRef(onPickBox)
  pickRef.current = onPickBox
  const picking = onPickBox !== undefined
  const placementsRef = useRef(placements)
  placementsRef.current = placements
  const groups = useRef(new Map<string, Group>())
  const canvas = useThree((s) => s.gl?.domElement)
  const byBox = useMemo(() => new Map(boxes.map((b) => [b.id, b])), [boxes])
  const canMove = useMemo(() => (movable ? new Set(movable) : null), [movable])
  const brightSet = useMemo(() => new Set(bright ?? []), [bright])
  // what is isolated now: a chip pinning, unpinning or re-pinning from outside the canvas changes it
  const isolateKey = fadeOthers ? [...brightSet].sort().join('\n') : ''
  const seenIsolate = useRef(isolateKey)
  useEffect(() => {
    if (seenIsolate.current === isolateKey) return
    seenIsolate.current = isolateKey
    if (pickPending.current) pickPending.current = false
    else lastTapped.current = null
  }, [isolateKey])
  // one bay numbers its height ruler: the first loadable one
  const rulerBay = hold.bays.find((b) => b.autoLoad) ?? hold.bays[0]
  const pad = useMemo(() => offGridPad(hold.bays, offGrid ?? []), [hold.bays, offGrid])
  // the pad is framed and centred with the bays
  const sceneBays = useMemo(() => (pad ? [...hold.bays, pad.bay] : hold.bays), [hold.bays, pad])
  // with the hologram, the grids stand at their calibrated placements and the pad beside them
  const placed = useMemo((): PlacedBays | undefined => {
    if (!holo?.placed) return undefined
    return pad ? { ...holo.placed, [pad.bay.id]: padTransform(pad.bay, hold.bays, hold.anchored, holo.placed) } : holo.placed
  }, [holo, pad, hold.bays, hold.anchored])
  const hullBox = holo?.hull?.box
  const hullModel = holo?.model
  const hullFrame = useMemo(() => (hullBox && hullModel ? hullCorners(hullBox, hullModel) : undefined), [hullBox, hullModel])
  // FRONT and RAMP: on the bays drawn, as they are placed (the hologram's grids included), sized to what is framed
  const compass = useMemo(
    () => holdCompass(hold.bays, hold.anchored, sceneBays, placed, hold.fore, hullFrame),
    [hold.bays, hold.anchored, sceneBays, placed, hold.fore, hullFrame]
  )

  const noted = useRef(false)
  const begin = (next: Move): void => {
    moveRef.current = next
    setMove(next)
    ghostRef.current = null
    lastHit.current = null
    setGhost(null)
    // a box with another on top goes nowhere: the same support rule the reducer applies before the stop
    const carrier = carriesOthers(hold.bays, placements, next.boxId)
    if (carrier || noted.current) onNote?.(carrier ? CARRIER_NOTE : null)
    noted.current = carrier
    onMoving?.(true)
  }

  // a release ends every press: a later release (a pan that started off the hold) is never a tap
  useEffect(() => {
    const clear = (): void => {
      downAt.current = null
    }
    window.addEventListener('pointerup', clear)
    window.addEventListener('pointercancel', clear)
    return () => {
      window.removeEventListener('pointerup', clear)
      window.removeEventListener('pointercancel', clear)
    }
  }, [])

  // a click or tap that hit no box (the canvas's onPointerMissed): null, unless it was an orbit drag (its press too far
  // away) or a move was under way at its press (the move's own tap handled it)
  // (R3F also reports a still right-click or a double-click on nothing as a miss: only a click counts)
  useEffect(() => {
    if (!picking || !pointerMissed) return
    // capture: seen before any box handler, so `moving` is the state the press found
    const press = (e: PointerEvent): void => {
      lastPress.current = { x: e.clientX, y: e.clientY, moving: moveRef.current !== null }
    }
    window.addEventListener('pointerdown', press, true)
    pointerMissed.current = (e: MouseEvent): void => {
      const from = lastPress.current
      lastPress.current = null
      if (e.type !== 'click' || !from || from.moving || moveRef.current) return
      if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > TAP_SLOP) return
      lastTapped.current = null
      pickRef.current?.(null)
    }
    return () => {
      window.removeEventListener('pointerdown', press, true)
      pointerMissed.current = null
    }
  }, [picking, pointerMissed])

  /**
   * Where a pointer ray first meets a loadable bay: its floor or a box standing in it (never the box being moved),
   * the nearest across bays. Only the bays are looked at, in each bay's own frame (its drawn group, hologram
   * placement included): the hull, labels and every other mesh are ignored.
   */
  const targetOf = useCallback(
    (ray: Ray | null | undefined, moving: string | null): BayHit | null => {
      if (!ray) return null
      let best: (BayHit & { t: number }) | null = null
      for (const bay of hold.bays) {
        const group = groups.current.get(bay.id)
        if (!bay.autoLoad || !group) continue
        const local = ray.clone().applyMatrix4(new Matrix4().copy(group.matrixWorld).invert())
        const origin = { x: local.origin.x + bay.w / 2, y: local.origin.y + bay.h / 2, z: local.origin.z + bay.l / 2 }
        const standing = placements.filter((p) => p.bayId === bay.id && p.boxId !== moving)
        const hit = rayHitInBay(bay, origin, local.direction, standing)
        // the bay groups are never scaled: distances along the ray compare across bays
        if (hit && (!best || hit.t < best.t)) best = { bay, point: hit.point, t: hit.t }
      }
      return best && { bay: best.bay, point: best.point }
    },
    [hold.bays, placements]
  )

  const snap = useCallback(
    (hit: BayHit | null, m: Move, keep = true): void => {
      lastHit.current = hit
      if (!hit) {
        ghostRef.current = null
        setGhost(null)
        return
      }
      // with stays, a box rests only on carriers that stay aboard at least as long (the planner's rule for a pin)
      const leaves = stays?.[m.boxId] ?? Infinity
      const rest: Occupied[] = placements
        .filter((p) => p.boxId !== m.boxId)
        .map((p) => {
          const size = byBox.get(p.boxId)?.size ?? p.w * p.l * p.h
          return { ...p, size: !stays || (stays[p.boxId] ?? -Infinity) >= leaves ? size : 0 }
        })
      const size = byBox.get(m.boxId)?.size ?? 1
      // the spot shown so far is kept on a cell boundary (hysteresis), but not across a turn the user asked for
      const previous = keep ? (ghostRef.current?.placement ?? null) : null
      const snapped = snapNear(hit.bay, { id: m.boxId, size }, hit.point, rest, m.turned !== flip, previous)
      const result = carriesOthers(hold.bays, placements, m.boxId) ? { ...snapped, legal: false } : snapped
      const shown = ghostRef.current
      ghostRef.current = result
      // a pointer move inside the same cell draws nothing new
      if (!shown || !sameSnap(shown, result)) setGhost(result)
    },
    [byBox, placements, flip, stays, hold.bays]
  )

  // drag moves: at most one per animation frame (the first at once, the latest of the rest on the next frame)
  const frameBusy = useRef(false)
  const frame = useRef<number | null>(null)
  const queued = useRef<{ ray: Ray | null } | null>(null)
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current)
    },
    []
  )
  const track = (ray: Ray | null): void => {
    const m = moveRef.current
    if (m?.mode !== 'drag') return
    frameBusy.current = true
    frame.current = requestAnimationFrame(() => {
      frame.current = null
      frameBusy.current = false
      const next = queued.current
      queued.current = null
      if (next) track(next.ray)
    })
    snap(targetOf(ray, m.boxId), m)
  }
  const dragMove = (e: ThreeEvent<PointerEvent>): void => {
    if (moveRef.current?.mode !== 'drag') return
    e.stopPropagation()
    // R3F reuses its ray: keep a copy for the frame
    const ray = e.ray ? e.ray.clone() : null
    if (frameBusy.current) queued.current = { ray }
    else track(ray)
  }

  // ends a move; only a legal ghost commits, a cancel or a spot off the bays never
  const finish = useCallback((commit = true): void => {
    const m = moveRef.current
    // a move still waiting for its frame is where the pointer was released
    const pending = queued.current
    queued.current = null
    if (commit && pending && m?.mode === 'drag') snap(targetOf(pending.ray, m.boxId), m)
    const g = ghostRef.current
    if (commit && g && g.legal && m) onMoveBox?.(g.placement)
    // a move committed or cancelled: the next tap on any box is a first tap
    if (m) lastTapped.current = null
    moveRef.current = null
    ghostRef.current = null
    lastHit.current = null
    setMove(null)
    setGhost(null)
    if (noted.current) onNote?.(null)
    noted.current = false
    // the controls back on and ROTATE reset, after a drag or a tap move alike
    if (m) onDragChange?.(false)
    if (m) onMoving?.(false)
  }, [onMoveBox, onDragChange, onMoving, onNote, snap, targetOf])

  // a turn while the pointer rests re-snaps the ghost in the asked orientation
  useEffect(() => {
    if (move && lastHit.current) snap(lastHit.current, move, false)
  }, [flip, move, snap])

  // a move under way: Esc cancels it, and the BCA menu leaves it alone
  useEscClaim(move !== null)
  useEffect(() => {
    if (!move) return
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') finish(false)
    }
    window.addEventListener('keydown', key)
    if (move.mode === 'tap') return () => window.removeEventListener('keydown', key)
    const up = (e: PointerEvent): void => {
      if (move.pointerId !== null && e.pointerId !== move.pointerId) return
      const from = dragFrom.current
      dragFrom.current = null
      // a click: released where it was pressed, the box not taken anywhere (no ghost, or one on its own spot from a
      // shaking hand); nothing is committed and the box is picked
      const pick = pickRef.current
      const at = placementsRef.current.find((p) => p.boxId === move.boxId)
      const g = ghostRef.current
      const click = pick && from && Math.hypot(e.clientX - from.x, e.clientY - from.y) <= TAP_SLOP && (!g || (at && samePlace(g.placement, at)))
      if (!click) {
        finish()
        return
      }
      finish(false)
      pick(move.boxId)
    }
    const cancel = (): void => finish(false)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    // leaving the canvas drops the ghost: a release outside must not commit the last spot
    const el = canvas as HTMLElement | undefined
    const leave = (): void => {
      queued.current = null
      snap(null, move)
    }
    el?.addEventListener?.('pointerleave', leave)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      el?.removeEventListener?.('pointerleave', leave)
    }
  }, [move, finish, snap, canvas])

  const pressed = (e: ThreeEvent<PointerEvent>): void => {
    downAt.current = screenAt(e)
  }
  // a release is a tap once: its press is spent either way
  const isTap = (e: ThreeEvent<PointerEvent>): boolean => {
    const from = downAt.current
    downAt.current = null
    if (!from) return false
    const at = screenAt(e)
    return Math.hypot(at.x - from.x, at.y - from.y) <= TAP_SLOP
  }

  // the tap after a selection: a legal spot moves the box there; an illegal one shows the red ghost and
  // keeps the selection; a tap off every bay cancels. The same ray targeting and legality as a drag.
  const tapSpot = (e: ThreeEvent<PointerEvent>, m: Move): void => {
    const hit = targetOf(e.ray, m.boxId)
    if (!hit) {
      finish(false)
      lastTapped.current = null
      pickRef.current?.(null)
      return
    }
    snap(hit, m)
    if (ghostRef.current?.legal) finish()
  }

  const boxDown = (p: BoxPlacement, e: ThreeEvent<PointerEvent>): void => {
    pressed(e)
    // a finger selects on release (a tap) and otherwise turns the view; the mouse drags right away
    if (isTouch(e)) return
    e.stopPropagation()
    dragFrom.current = screenAt(e)
    const next: Move = { boxId: p.boxId, mode: 'drag', pointerId: e.nativeEvent?.pointerId ?? null, turned: p.rotated }
    begin(next)
    onDragChange?.(true)
  }

  /**
   * A release on a box. A drag ends on the window's pointer-up instead; the mouse takes no part in a tap move.
   * With onPickBox (LCC-R25): a finger's first tap on a box only picks it (the screen isolates its group); a second
   * tap on that same movable box, still isolated, selects it for a move (a chip's pin or a tap on another box of the
   * group does not count as the first tap); a tap on the selected box again cancels the move and keeps the isolate. Without onPickBox a finger's tap selects a movable box at once, as before.
   * With a box selected, a tap on another box on a bay stacks onto it when legal.
   */
  const boxUp = (p: BoxPlacement, e: ThreeEvent<PointerEvent>, movableHere: boolean, onBay: boolean): void => {
    const m = moveRef.current
    if (m?.mode === 'drag') return
    const touch = isTouch(e)
    const pick = pickRef.current
    if (!touch && (m || !pick)) return
    // a box off the bays while one is selected: the catch-all behind it takes the tap (a cancel)
    if (m && !onBay) return
    if (!isTap(e)) return
    e.stopPropagation()
    // the screen answered the last pick before this tap, or never will: a later isolate change is not the canvas's
    pickPending.current = false
    const select = (): void => begin({ boxId: p.boxId, mode: 'tap', pointerId: null, turned: p.rotated })
    if (!m) {
      // the second tap on the box the finger's last tap picked, its group still isolated (a chip's pin is no first tap)
      const again = fadeOthers && brightSet.has(p.boxId) && lastTapped.current === p.boxId
      if (touch && movableHere && (!pick || again)) {
        select()
        return
      }
      // a box that cannot move tapped again lets go (the screen unpins): the next tap on it starts over
      lastTapped.current = touch && !again ? p.boxId : null
      pickPending.current = pick !== undefined
      pick?.(p.boxId)
      return
    }
    if (m.boxId === p.boxId) {
      finish(false)
      return
    }
    // a tap on another box while one is selected: stack onto its top when that is legal, else select the
    // tapped box instead (one that cannot move keeps the red ghost); neither picks: the pin stays as it is
    const hit = targetOf(e.ray, m.boxId)
    if (hit) snap(hit, m)
    if (hit && ghostRef.current?.legal) finish()
    else if (movableHere) select()
  }

  const boxMesh = (p: BoxPlacement, bay: Bay, onBay: boolean): React.JSX.Element => {
    const box = byBox.get(p.boxId)
    const known = box !== undefined && box.destId !== null
    const badge = highlight[p.boxId]
    const picked = p.boxId === selected || (move?.mode === 'tap' && move.boxId === p.boxId)
    // the box being moved shows at full strength, whatever is pinned
    const moving = move?.boxId === p.boxId
    const tone = brightSet.has(p.boxId) ? 'bright' : fadeOthers && !picked && !moving ? 'xray' : undefined
    const dimmed = tone === undefined && dimOthers && badge === undefined && !picked && !moving
    // COLOR BY: its destination's colour or its commodity's; an x-ray box keeps its base colour
    const base = boxFill(boxColorIndex(colorBy, box, cargoColors))
    const fill = tone === 'bright' ? brightFill(base) : base
    const movableHere = onBay && onMoveBox !== undefined && (canMove === null || canMove.has(p.boxId))
    // while a box is selected by touch, every box on a bay is a spot to stack onto; with onPickBox, every box is a pick
    const tappable = movableHere || (onBay && move?.mode === 'tap') || picking
    return (
      <BoxMesh
        key={p.boxId}
        placement={p}
        bay={bay}
        // only the boxes in play keep a saturated destination color
        color={dimmed ? dimmedFill(fill) : fill}
        unknown={!known}
        // a box the hold view does not list has no commodity to mark
        mark={box ? codeOf(codes, box.commodity) : UNKNOWN_MARK}
        badge={badge}
        selected={picked}
        dimmed={dimmed}
        tone={tone}
        onPointerDown={movableHere ? (e) => boxDown(p, e) : tappable ? pressed : undefined}
        onPointerUp={tappable ? (e) => boxUp(p, e, movableHere, onBay) : undefined}
      />
    )
  }

  const tapping = move?.mode === 'tap' ? move : null
  const dragging = move?.mode === 'drag' ? move : null

  return (
    <HtmlTarget.Provider value={htmlTarget}>
      <ambientLight intensity={1.1} />
      <directionalLight position={[6, 12, 8]} intensity={1.8} />
      {move && (
        // around the whole scene: every pointer position reaches a handler, which follows the ray to the bays (a
        // pointer over no loadable bay clears the ghost, so releasing there cancels a drag and a tap there cancels
        // a selection)
        <mesh
          name="drag-catchall"
          onPointerMove={dragMove}
          onPointerDown={pressed}
          onPointerUp={(e) => {
            if (tapping && isTap(e)) tapSpot(e, tapping)
          }}
        >
          <sphereGeometry args={[1000, 8, 6]} />
          <meshBasicMaterial visible={false} side={BackSide} />
        </mesh>
      )}
      <CameraRig view={view} direction={direction} ship={hold.ship} touched={touched} bays={sceneBays} anchored={hold.anchored} placed={placed} hull={hullFrame} marks={compass.corners} insetTop={insetTop} />
      {holo?.hull && <HoloHull hull={holo.hull} model={holo.model} />}
      <HoldMarks compass={compass} />
      {hold.bays.map((bay) => (
        <BayShell
          key={bay.id}
          bay={bay}
          anchored={hold.anchored}
          allBays={sceneBays}
          placed={placed}
          selected={bay.id === selectedBay}
          rulerLabels={bay.id === rulerBay?.id}
        />
      ))}
      {pad && (
        <OffGridPadView pad={pad.bay} allBays={sceneBays} anchored={hold.anchored} placed={placed}>
          {pad.placements.map((p) => boxMesh(p, pad.bay, false))}
        </OffGridPadView>
      )}
      {hold.bays.map((bay) => {
        const { position, rotation } = bayTransform(bay, hold.anchored, sceneBays, placed)
        const { up, upFlip } = bayCtx(bay, 0)
        // the drag plane lies on the floor face
        const floorAt: Vec3 = [0, 0, 0]
        floorAt[up === 'x' ? 0 : up === 'y' ? 1 : 2] = ((upFlip ? 1 : -1) * (up === 'x' ? bay.w : up === 'y' ? bay.h : bay.l)) / 2
        // a box held under the mouse is shown as the ghost while there is one, else where it was (never gone); a
        // selected one stays in place
        const held = dragging && ghost ? dragging.boxId : null
        const shown = placements.filter((p) => p.bayId === bay.id && p.boxId !== held)
        return (
          <group
            key={bay.id}
            name={`cargo:${bay.id}`}
            position={position}
            rotation={rotation}
            ref={(g) => {
              if (g) groups.current.set(bay.id, g)
              else groups.current.delete(bay.id)
            }}
          >
            {shown.map((p) => boxMesh(p, bay, true))}
            {move && bay.autoLoad && (
              <mesh
                position={floorAt}
                rotation={up === 'y' ? [-Math.PI / 2, 0, 0] : up === 'x' ? [0, Math.PI / 2, 0] : [0, 0, 0]}
                onPointerMove={dragMove}
                onPointerDown={pressed}
                onPointerUp={(e) => {
                  if (!tapping || !isTap(e)) return
                  e.stopPropagation()
                  tapSpot(e, tapping)
                }}
                name={`drag-plane:${bay.id}`}
              >
                <planeGeometry args={planeSize(bay, up)} />
                <meshBasicMaterial visible={false} />
              </mesh>
            )}
            {ghost && move && ghost.placement.bayId === bay.id && (
              <mesh position={boxWorldPosition(ghost.placement, bay)} name="ghost">
                <boxGeometry args={[ghost.placement.w - GHOST_GAP, ghost.placement.h - GHOST_GAP, ghost.placement.l - GHOST_GAP]} />
                <meshBasicMaterial color={ghost.legal ? CYAN : RED} transparent opacity={0.45} depthWrite={false} />
              </mesh>
            )}
          </group>
        )
      })}
    </HtmlTarget.Provider>
  )
}

/** shown with the hull as a background: the ship has a model but no calibrated grid */
export const NO_GRID_DATA = 'NO CARGO GRID DATA FOR THIS SHIP YET'
export const LOADING_HOLOGRAM = 'LOADING HOLOGRAM'

/**
 * What the canvas draws for a hologram and its load status: the main grids at their placements (as soon as the
 * calibration is known; the hull joins them once loaded); for a ship without grid data, today's whole view (every bay,
 * box and the off-grid pad, moves included) with the hull behind it once loaded; or today's view alone (no hologram,
 * or the model unavailable).
 */
export function holoView(
  hold: ShipHold,
  hologram: HoloEntry | null | undefined,
  status: HoloStatus,
  hull: LoadedHull | null
): { hold: ShipHold; holo?: HoloSceneData; hullOnly: boolean; note: string | null } {
  if (!hologram) return { hold, hullOnly: false, note: null }
  if (status === 'unavailable') return { hold, hullOnly: false, note: HOLO_UNAVAILABLE }
  const layout = holoLayout(hold, hologram)
  const loading = status === 'ready' ? null : LOADING_HOLOGRAM
  if (layout.hullOnly && (status !== 'ready' || !hull)) return { hold, hullOnly: false, note: loading }
  if (layout.hullOnly) return { hold, holo: { placed: undefined, hull, model: hologram.model }, hullOnly: true, note: NO_GRID_DATA }
  return {
    hold: { ...hold, bays: layout.bays },
    holo: { placed: layout.placed, hull: status === 'ready' ? hull : null, model: hologram.model },
    hullOnly: false,
    note: loading
  }
}

/**
 * The hologram to draw: an estimate seed becomes the estimate once its model is ready (until then it is a hull with no
 * grids, shown LOADING HOLOGRAM); a FleetYards entry that places only some grids gets the estimate's placements for
 * the others (until then they stand where today's view puts them); any other entry as it is.
 */
export function resolveHologram(hologram: HoloEntry | null | undefined, hold: ShipHold, status: HoloStatus, hull: LoadedHull | null): HoloEntry | null {
  if (!hologram) return null
  if (!hologram.seed || status !== 'ready' || !hull) return hologram
  const made = estimateHoloEntry(hologram.slug, hull.box, hold)
  if (hologram.source === HOLO_SOURCE_ESTIMATE) return made
  const { seed: _seed, ...placed } = hologram
  return { ...placed, grids: { ...made.grids, ...hologram.grids } }
}

/** the pixel ratio while the hull is drawn: its additive overdraw costs per pixel (a tablet's 2x screen doubles it) */
const HULL_MAX_DPR = 1.5
/** the canvas's device-pixel-ratio range */
export const canvasDpr = (hullShown: boolean): [number, number] => [1, hullShown ? HULL_MAX_DPR : 2]
/** the rotate control, shown only while a box is dragged or selected */
export const ROTATE_LABEL = 'ROTATE ⟳'
/** after a second lost WebGL context the hold is not drawn in 3D: the lists beside it still work */
export const HOLD_3D_LOST = '3D HOLD UNAVAILABLE · USE THE LISTS'

/** The 3D hold: bays, boxes by destination, camera presets, optional moving of boxes (drag or tap-tap). */
export default function HoldCanvas({ hologram, onHologram, onHologramEntry, onDragging, onDirection, ...props }: HoldCanvasProps): React.JSX.Element {
  // lost WebGL contexts: the first brings a fresh canvas without the hologram, the second a plain message
  const [lost, setLost] = useState(0)
  const glCanvas = useRef<HTMLCanvasElement | null>(null)
  const [canvasEl, setCanvasEl] = useState<HTMLCanvasElement | null>(null)
  useEffect(() => {
    if (!canvasEl) return
    const onLost = (): void => {
      // only the canvas in use: R3F's own teardown of a replaced one loses its context too
      if (glCanvas.current !== canvasEl) return
      glCanvas.current = null
      setLost((n) => n + 1)
    }
    canvasEl.addEventListener('webglcontextlost', onLost)
    return () => canvasEl.removeEventListener('webglcontextlost', onLost)
  }, [canvasEl])
  const wanted = lost === 0 ? (hologram ?? null) : null
  const { status, hull } = useHoloHull(wanted?.slug ?? null)
  useEffect(() => {
    onHologram?.(status)
  }, [onHologram, status])
  // an estimate seed is made into the estimate from the model's bounds once it has loaded (holoEstimate)
  const entry = useMemo(() => resolveHologram(wanted, props.hold, status, hull), [wanted, props.hold, status, hull])
  useEffect(() => {
    if (wanted?.seed && entry && !entry.seed) onHologramEntry?.(entry)
  }, [wanted, entry, onHologramEntry])
  const shown = useMemo(() => holoView(props.hold, entry, status, hull), [props.hold, entry, status, hull])
  const [dragging, setDragging] = useState(false)
  // a box is being moved (dragged, or selected by touch): only then can it be rotated
  const [moving, setMoving] = useState(false)
  const [flip, setFlip] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const controls = useRef<{ enabled: boolean; target: Vector3; object: { position: Vector3 } } | null>(null)
  // reported once an orbit ends, never while it runs: every change is written to disk by the server
  const orbitEnded = (): void => {
    const c = controls.current
    if (!c || !onDirection) return
    const p = c.object.position
    const d = normalizeDirection([p.x - c.target.x, p.y - c.target.y, p.z - c.target.z])
    // a tap or a wheel zoom ends an orbit too: the shared direction it left unchanged is not sent again
    const shared = props.direction ? normalizeDirection(props.direction) : null
    if (d && !(shared && sameDirection(d, shared))) onDirection(d)
  }
  // the HTML labels' one element: set before the canvas renders its scene, never moved
  const wrapper = useRef<HTMLDivElement>(null)
  // a click or tap that hit no box, handed to the scene (set there while onPickBox is)
  const missed = useRef<((e: MouseEvent) => void) | null>(null)
  // the owner orbited, zoomed or panned since the camera was last framed: a resize then keeps the camera (HWC-R7)
  const cameraTouched = useRef(false)
  const onDragChange = (d: boolean): void => {
    // switch the controls off at once: the orbit handler already saw this pointer-down
    if (controls.current) controls.current.enabled = !d
    setDragging(d)
    onDragging?.(d)
    if (!d) setFlip(false)
  }
  const onMoving = useCallback((m: boolean): void => {
    setMoving(m)
    if (!m) setFlip(false)
  }, [])
  useEffect(() => {
    if (!moving) return
    const key = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null
      // typing in a field is not a turn
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
      if (e.key === 'r' || e.key === 'R') setFlip((f) => !f)
    }
    window.addEventListener('keydown', key)
    if (!dragging) return () => window.removeEventListener('keydown', key)
    // a right-click while dragging turns the box (and opens no menu)
    const menu = (e: MouseEvent): void => {
      e.preventDefault()
      setFlip((f) => !f)
    }
    window.addEventListener('contextmenu', menu)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('contextmenu', menu)
    }
  }, [moving, dragging])
  if (lost >= 2) {
    return (
      <div className="hold-canvas hold-loading" data-view={props.view}>
        <p className="label" role="status">
          {HOLD_3D_LOST}
        </p>
      </div>
    )
  }
  return (
    <div className="hold-canvas" data-view={props.view} ref={wrapper}>
      <Canvas
        key={lost}
        dpr={canvasDpr(shown.holo?.hull != null)}
        gl={{ antialias: true }}
        camera={{ fov: FOV, position: [20, 16, 20] }}
        frameloop="demand"
        onPointerMissed={(e) => missed.current?.(e)}
        onCreated={({ gl }) => {
          glCanvas.current = gl.domElement
          setCanvasEl(gl.domElement)
        }}
      >
        <OrbitControls
          ref={controls as never}
          makeDefault
          enabled={!dragging}
          enableDamping={false}
          onStart={() => {
            cameraTouched.current = true
          }}
          onEnd={orbitEnded}
        />
        <HoldScene
          {...props}
          hold={shown.hold}
          holo={shown.holo}
          flip={flip}
          onDragChange={onDragChange}
          onMoving={onMoving}
          htmlTarget={wrapper}
          onNote={setNote}
          pointerMissed={missed}
          touched={cameraTouched}
        />
      </Canvas>
      {shown.note && (
        <p className={`hold-holo-note${shown.note === HOLO_UNAVAILABLE ? ' amber' : ''}`} role="status">
          {shown.note}
        </p>
      )}
      {note && (
        <p className="hold-move-note" role="status">
          {note}
        </p>
      )}
      {props.onMoveBox && moving && (
        // only while a box is being moved; pointer-down, not click: a second finger can turn the box while the
        // first holds it
        <button type="button" className={`hold-turn${flip ? ' on' : ''}`} aria-pressed={flip} onPointerDown={() => setFlip((f) => !f)}>
          {ROTATE_LABEL}
        </button>
      )}
    </div>
  )
}
