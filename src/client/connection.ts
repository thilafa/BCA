import { setLocationColors } from './components/locationColors'
import type { Body } from '@core/data/bodies'
import type { Ship, Location } from '@core/data/reference'
import type { Command } from '@core/model/commands'
import type { AppState, ArchivedRun, RunSummary } from '@core/model/types'
import type { PlanView } from '@core/plan/buildPlan'
import type { PlanDiff } from '@core/plan/diff'
import type { ReadResult, ReadTarget } from '@core/reader/types'
import type { CameraDirection } from '@shared/camera'
import type { ClientMsg, OverlayRuntime, PublicSettings, ReadQueueStatus, ServerMsg, SettingsPatch, ViewState } from '@shared/protocol'

export type StatusMsg = ServerMsg & { type: 'status' }
export type AckResult = { ok: boolean; error?: string }
/** readNow's answer: the ack, and for a targeted request the read it brought (it arrives just before the ack) */
export type ReadAck = AckResult & { read?: ReadResult }

export interface ConnectionSnapshot {
  connected: boolean
  state: AppState | null
  plan: PlanView | null
  settings: PublicSettings | null
  ships: Ship[]
  locations: Location[]
  /** the star, planets, moons and jump points the 3D route map draws */
  bodies: Body[]
  status: StatusMsg | null
  /** this connection is from the PC running BCA (API keys can only be changed there) */
  local: boolean
  /**
   * every contract read still waiting (from this client's SCAN, another client's or the hotkey), oldest first, at most
   * MAX_READS (the oldest goes). A read leaves when any client applied it or it is discarded here. A CAPTURE FROM
   * SCREEN (`fill`) is never here: only the editor that asked gets it, from its readNow (CF-R15)
   */
  reads: ReadResult[]
  /**
   * the read on show, one of `reads`; null when none waits. A new read goes on show only when none is: the app puts a
   * read it does not apply on its own on show (showRead), so a clean read never takes the view
   */
  read: ReadResult | null
  /** the latest read this client asked for with a targeted CAPTURE (`apply`): only this client auto-applies it (CF-R16) */
  ownRead: string | null
  /** the read whose apply is the latest user action on the PC (any client): its banner UNDO may still revert it */
  undoableRead: string | null
  /** Polish 4: a summary of every archived run, oldest first (state.history holds only the recent ones in full) */
  historyIndex: RunSummary[]
  /** ARCHIVE RUN is the latest user action on the PC: its banner UNDO reverts it */
  undoableArchive: boolean
  /** how many captures the PC took since this client connected (capture.taken; this PC's connections only) */
  captures: number
  /** the view every screen shares (hold camera, held stop); null until the PC sends it */
  view: ViewState | null
  /** the in-game overlay's runtime (playing / editing, hidden, step ticks); null until the PC sends it */
  overlay: OverlayRuntime | null
  /** what the PC's reader is doing (captures waiting, reading, full, a failed capture); null until the PC sends it */
  readQueue: ReadQueueStatus | null
}

export interface ConnectionOptions {
  pageUrl?: string
  WebSocketImpl?: typeof WebSocket
}

/** sendBatch's answer to an empty batch (it is never sent: the server would ack it ok and nothing would change) */
export const NOTHING_TO_RECORD = 'NOTHING TO RECORD'

const MIN_DELAY_MS = 500
const MAX_DELAY_MS = 5000
const OPEN = 1
const REQUEST_TIMEOUT_MS = 15000
/** how many reads wait for review at most, per client */
export const MAX_READS = 10
/** a read waits for the capture and an AI call, which may fall back to OCR */
const READ_TIMEOUT_MS = 120000

interface Pending {
  /** messages with this request's id that do not pass are skipped (e.g. the ok ack ahead of a capture.preview) */
  accept?: (msg: ServerMsg) => boolean
  resolve: (msg: ServerMsg) => void
  reject: (err: Error) => void
}

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never

/** Live link to the main process: holds the latest server state and request/response bookkeeping. */
export class BcaConnection {
  private snapshot: ConnectionSnapshot = {
    connected: false,
    state: null,
    plan: null,
    settings: null,
    ships: [],
    locations: [],
    bodies: [],
    status: null,
    local: false,
    reads: [],
    read: null,
    ownRead: null,
    undoableRead: null,
    historyIndex: [],
    undoableArchive: false,
    captures: 0,
    view: null,
    overlay: null,
    readQueue: null
  }
  private listeners = new Set<() => void>()
  private pending = new Map<string, Pending>()
  /** how many targeted read requests of this client still wait for their ack */
  private asking = 0
  /** targeted reads received while this client waits for a targeted request: its ack names which one is its own */
  private seenReads = new Map<string, ReadResult>()
  /** reads an ack named as this client's before the read itself arrived (only if the server sent the ack first) */
  private ownAhead = new Set<string>()
  private socket: WebSocket | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private delay = MIN_DELAY_MS
  private disposed = false
  private readonly wsUrl: string
  private readonly WS: typeof WebSocket

  constructor(options: ConnectionOptions = {}) {
    const page = new URL(options.pageUrl ?? window.location.href)
    const url = new URL('/ws', page)
    url.protocol = page.protocol === 'https:' ? 'wss:' : 'ws:'
    const token = page.searchParams.get('token')
    if (token) url.searchParams.set('token', token)
    this.wsUrl = url.toString()
    this.WS = options.WebSocketImpl ?? WebSocket
  }

  getSnapshot = (): ConnectionSnapshot => this.snapshot

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  connect(): void {
    this.disposed = false
    const socket = new this.WS(this.wsUrl)
    this.socket = socket
    socket.onopen = () => {
      this.delay = MIN_DELAY_MS
      this.update({ connected: true })
    }
    socket.onmessage = (e) => {
      let msg: ServerMsg
      try {
        msg = JSON.parse(String(e.data)) as ServerMsg
      } catch {
        return // ignore malformed frames
      }
      this.handle(msg)
    }
    socket.onclose = () => {
      if (this.socket !== socket) return
      this.socket = null
      this.rejectAll()
      this.update({ connected: false })
      if (this.disposed) return
      this.timer = setTimeout(() => this.connect(), this.delay)
      this.delay = Math.min(this.delay * 2, MAX_DELAY_MS)
    }
  }

  dispose(): void {
    this.disposed = true
    if (this.timer) clearTimeout(this.timer)
    const socket = this.socket
    this.socket = null
    socket?.close()
    this.rejectAll()
  }

  send(command: Command): Promise<AckResult> {
    return this.ack({ type: 'command', command })
  }

  /**
   * `readId`: the batch applies that screen read; the server applies a read once and tells every client. `auto`: BCA
   * applies it on its own (a clean freight read), not the owner's tap
   */
  sendBatch(commands: Command[], readId?: string, opts?: { auto?: boolean }): Promise<AckResult> {
    // an empty batch changes nothing yet acks ok: never sent, so a caller that built nothing hears about it (a read's
    // apply, with its readId, still goes: it marks the read applied everywhere)
    if (commands.length === 0 && readId === undefined) return Promise.resolve({ ok: false, error: NOTHING_TO_RECORD })
    return this.ack({ type: 'batch', commands, ...(readId === undefined ? {} : { readId }), ...(opts?.auto ? { auto: true as const } : {}) })
  }

  /** Turns the shared hold camera (every screen follows); the ack refuses a direction with no length. */
  setCamera(direction: CameraDirection): Promise<AckResult> {
    return this.ack({ type: 'view.camera', direction })
  }

  /** Drops the held stop on every screen. */
  releaseHeld(): Promise<AckResult> {
    return this.ack({ type: 'view.release' })
  }

  /** Switches the overlay between playing and editing (this PC only). */
  overlayMode(mode: OverlayRuntime['mode']): Promise<AckResult> {
    return this.ack({ type: 'overlay.mode', mode })
  }

  /** Steps the overlay's hold by one, as the previous / next hotkeys do (this PC only). */
  overlayStep(delta: 1 | -1): Promise<AckResult> {
    return this.ack({ type: 'overlay.step', delta })
  }

  async preview(commands: Command[]): Promise<{ plan: PlanView; diff: PlanDiff }> {
    const msg = await this.request({ type: 'preview', commands })
    if (msg.type === 'ack') throw new Error(msg.error ?? 'request failed')
    if (msg.type !== 'preview') throw new Error('unexpected response')
    return { plan: msg.plan, diff: msg.diff }
  }

  /** one archived run in full (HISTORY); null when the PC has no such run */
  async historyRun(id: string): Promise<ArchivedRun | null> {
    const msg = await this.request({ type: 'history.run', id })
    if (msg.type === 'ack') throw new Error(msg.error ?? 'request failed')
    if (msg.type !== 'history.run') throw new Error('unexpected response')
    return msg.run
  }

  /** `readId`: revert only the apply of that read, refused once anything else was done since */
  async undo(readId?: string): Promise<void> {
    await this.ackOrThrow(readId === undefined ? { type: 'undo' } : { type: 'undo', readId })
  }

  async updateSettings(patch: SettingsPatch): Promise<void> {
    await this.ackOrThrow({ type: 'settings.update', patch })
  }

  async resync(): Promise<void> {
    await this.ackOrThrow({ type: 'log.resync' })
  }

  /**
   * Captures and reads the contract on the PC. The result arrives in `reads` (also for the hotkey); the ack says if it
   * worked. `target`: a CAPTURE for one contract; the result carries it and comes back with the ack as `read` too. A
   * `fill` result comes back only that way (CF-R15).
   */
  async readNow(target?: ReadTarget): Promise<ReadAck> {
    if (target === undefined) return this.ack({ type: 'read.request' }, READ_TIMEOUT_MS)
    this.asking++
    let readId: string | undefined
    try {
      const msg = await this.request({ type: 'read.request', target }, READ_TIMEOUT_MS)
      if (msg.type !== 'ack') throw new Error('unexpected response')
      readId = msg.readId
      const ack: AckResult = { ok: msg.ok, error: msg.error }
      // bound by the id the server gave this request, never by arrival order or target: reads are queued, and other
      // devices' reads for the same contract reach this client too
      const read = readId === undefined ? undefined : this.seenReads.get(readId)
      if (read) return { ...ack, read }
      // the read is still on its way: it is marked this client's own when it arrives
      if (readId !== undefined && target.mode === 'apply') this.ownAhead = new Set([...this.ownAhead, readId].slice(-MAX_READS))
      return ack
    } finally {
      this.asking--
      if (readId !== undefined) this.seenReads.delete(readId)
      if (this.asking === 0) this.seenReads.clear()
    }
  }

  /** Teaches the box size of a freight read's tile (Polish 2 §4.3); throws the server's reason when refused. */
  async teachFreight(readId: string, tile: number, size: number): Promise<void> {
    await this.ackOrThrow({ type: 'freight.teach', readId, tile, size })
  }

  /** Forgets the taught box sizes of one size, or all (null); this PC only. */
  async forgetFreight(size: number | null): Promise<void> {
    await this.ackOrThrow({ type: 'freight.forget', size })
  }

  /** REPORT READ: keeps read `readId`'s capture with a report naming `contractId`; the ack refuses a capture not kept. */
  reportRead(readId: string, contractId: string): Promise<AckResult> {
    return this.ack({ type: 'read.report', readId, contractId })
  }

  /** Opens the captures folder in the file manager (this PC only). */
  openCapturesFolder(): Promise<AckResult> {
    return this.ack({ type: 'captures.openFolder' })
  }

  /** FIX: allows the LAN port through Windows Firewall (this PC only); the status' `firewall` follows the ack. */
  fixFirewall(): Promise<AckResult> {
    return this.ack({ type: 'firewall.fix' })
  }

  /** Restarts BCA into the downloaded update (this PC only); resolves with the ack, which refuses when none is ready. */
  installUpdate(): Promise<AckResult> {
    return this.ack({ type: 'update.install' })
  }

  /** Checks for an update now (this PC only); resolves with the ack, which refuses when updates are off or busy. */
  checkForUpdate(): Promise<AckResult> {
    return this.ack({ type: 'update.check' })
  }

  /** The full game frame for calibrating the crop; throws the server's reason when the capture failed or this is a LAN device. */
  async capturePreview(): Promise<string> {
    const msg = await this.request({ type: 'capture.preview' }, REQUEST_TIMEOUT_MS * 2, (m) => m.type === 'capture.preview' || (m.type === 'ack' && !m.ok))
    if (msg.type === 'ack') throw new Error(msg.error ?? 'capture failed')
    if (msg.type !== 'capture.preview') throw new Error('unexpected response')
    if (msg.dataUrl === null) throw new Error(msg.error ?? 'capture failed')
    return msg.dataUrl
  }

  /** Drops a read from this client's queue: the one on show, or the read `id`; the next one waiting shows. */
  dismissRead(id: string | undefined = this.snapshot.read?.id): void {
    if (id !== undefined) this.removeRead(id)
  }

  /** Puts a waiting read on show. */
  showRead(id: string): void {
    const read = this.snapshot.reads.find((r) => r.id === id)
    if (read && read !== this.snapshot.read) this.update({ read })
  }

  /** Shows a read again on this client (its auto-apply was undone), to review it. */
  restoreRead(read: ReadResult): void {
    this.update({ reads: [...this.snapshot.reads.filter((r) => r.id !== read.id), read].slice(-MAX_READS), read })
  }

  /** the read on show leaves for the one after it, else the one before it */
  private removeRead(id: string): void {
    const { reads, read } = this.snapshot
    const i = reads.findIndex((r) => r.id === id)
    if (i < 0) return
    const rest = reads.filter((r) => r.id !== id)
    this.update({ reads: rest, read: read?.id === id ? (rest[i] ?? rest[i - 1] ?? null) : read })
  }

  private async ackOrThrow(body: DistributiveOmit<ClientMsg, 'requestId'>): Promise<void> {
    const res = await this.ack(body)
    if (!res.ok) throw new Error(res.error ?? 'request failed')
  }

  private async ack(body: DistributiveOmit<ClientMsg, 'requestId'>, timeoutMs?: number): Promise<AckResult> {
    const msg = await this.request(body, timeoutMs)
    if (msg.type !== 'ack') throw new Error('unexpected response')
    return { ok: msg.ok, error: msg.error }
  }

  private request(body: DistributiveOmit<ClientMsg, 'requestId'>, timeoutMs = REQUEST_TIMEOUT_MS, accept?: Pending['accept']): Promise<ServerMsg> {
    const socket = this.socket
    if (!socket || socket.readyState !== OPEN) return Promise.reject(new Error('disconnected'))
    const requestId = crypto.randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId)
        reject(new Error('timeout'))
      }, timeoutMs)
      this.pending.set(requestId, {
        accept,
        resolve: (m) => (clearTimeout(timer), resolve(m)),
        reject: (e) => (clearTimeout(timer), reject(e))
      })
      socket.send(JSON.stringify({ ...body, requestId }))
    })
  }

  private handle(msg: ServerMsg): void {
    switch (msg.type) {
      case 'snapshot':
        this.update({
          state: msg.state,
          plan: msg.plan,
          settings: msg.settings,
          ships: msg.ships,
          locations: msg.locations,
          bodies: msg.bodies,
          undoableRead: msg.undoableRead ?? null,
          historyIndex: msg.historyIndex ?? [],
          undoableArchive: msg.undoableArchive ?? false
        })
        break
      case 'session':
        this.update({ local: msg.local })
        break
      case 'view':
        this.update({ view: msg.view })
        break
      case 'overlay':
        this.update({ overlay: msg.overlay })
        break
      case 'readQueue':
        this.update({ readQueue: msg.queue })
        break
      case 'status':
        this.update({ status: msg })
        break
      case 'read.result': {
        const result = msg.result
        const target = result.target
        // a targeted read may answer one of this client's requests: its ack (just after) names it
        if (target && this.asking > 0) this.seenReads.set(result.id, result)
        // this client's own read is known as it arrives: its copy names the pending request (or its ack came first), so
        // `ownRead` changes with `reads` and the app judges the read as its own (CF-R16)
        const own = target?.mode === 'apply' && ((msg.requestId !== undefined && this.pending.has(msg.requestId)) || this.ownAhead.delete(result.id))
        // a CAPTURE FROM SCREEN fills the editor that asked, through its readNow: it never replaces the read under
        // review, here or on any other client (CF-R15)
        if (target?.mode === 'fill') break
        const reads = [...this.snapshot.reads.filter((r) => r.id !== result.id), result].slice(-MAX_READS)
        const shown = this.snapshot.read
        const read = shown && reads.some((r) => r.id === shown.id) ? shown : result
        this.update(own ? { reads, read, ownRead: result.id } : { reads, read })
        break
      }
      case 'read.applied':
        this.removeRead(msg.readId)
        break
      case 'capture.taken':
        this.update({ captures: this.snapshot.captures + 1 })
        break
      case 'ack':
      case 'preview':
      case 'history.run':
      case 'capture.preview': {
        const p = this.pending.get(msg.requestId)
        if (p && (!p.accept || p.accept(msg))) {
          this.pending.delete(msg.requestId)
          p.resolve(msg)
        }
        break
      }
    }
  }

  private rejectAll(): void {
    for (const p of this.pending.values()) p.reject(new Error('disconnected'))
    this.pending.clear()
  }

  private update(patch: Partial<ConnectionSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch }
    // the shared location colors are in place before any subscriber re-renders
    if (patch.state) setLocationColors(patch.state.locationColors)
    for (const l of this.listeners) l()
  }
}
