import type { Ship, Location } from '@core/data/reference'
import type { Command } from '@core/model/commands'
import type { AppState } from '@core/model/types'
import type { PlanView } from '@core/plan/buildPlan'
import type { PlanDiff } from '@core/plan/diff'
import type { ClientMsg, PublicSettings, ServerMsg, SettingsPatch } from '@shared/protocol'

export type StatusMsg = ServerMsg & { type: 'status' }
export type AckResult = { ok: boolean; error?: string }

export interface ConnectionSnapshot {
  connected: boolean
  state: AppState | null
  plan: PlanView | null
  settings: PublicSettings | null
  ships: Ship[]
  locations: Location[]
  status: StatusMsg | null
  /** this connection is from the PC running BCA (API keys can only be changed there) */
  local: boolean
}

export interface ConnectionOptions {
  pageUrl?: string
  WebSocketImpl?: typeof WebSocket
}

const MIN_DELAY_MS = 500
const MAX_DELAY_MS = 5000
const OPEN = 1
const REQUEST_TIMEOUT_MS = 15000

interface Pending {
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
    status: null,
    local: false
  }
  private listeners = new Set<() => void>()
  private pending = new Map<string, Pending>()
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

  sendBatch(commands: Command[]): Promise<AckResult> {
    return this.ack({ type: 'batch', commands })
  }

  async preview(commands: Command[]): Promise<{ plan: PlanView; diff: PlanDiff }> {
    const msg = await this.request({ type: 'preview', commands })
    if (msg.type === 'ack') throw new Error(msg.error ?? 'request failed')
    if (msg.type !== 'preview') throw new Error('unexpected response')
    return { plan: msg.plan, diff: msg.diff }
  }

  async undo(): Promise<void> {
    await this.ackOrThrow({ type: 'undo' })
  }

  async updateSettings(patch: SettingsPatch): Promise<void> {
    await this.ackOrThrow({ type: 'settings.update', patch })
  }

  async resync(): Promise<void> {
    await this.ackOrThrow({ type: 'log.resync' })
  }

  private async ackOrThrow(body: DistributiveOmit<ClientMsg, 'requestId'>): Promise<void> {
    const res = await this.ack(body)
    if (!res.ok) throw new Error(res.error ?? 'request failed')
  }

  private async ack(body: DistributiveOmit<ClientMsg, 'requestId'>): Promise<AckResult> {
    const msg = await this.request(body)
    if (msg.type !== 'ack') throw new Error('unexpected response')
    return { ok: msg.ok, error: msg.error }
  }

  private request(body: DistributiveOmit<ClientMsg, 'requestId'>): Promise<ServerMsg> {
    const socket = this.socket
    if (!socket || socket.readyState !== OPEN) return Promise.reject(new Error('disconnected'))
    const requestId = crypto.randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId)
        reject(new Error('timeout'))
      }, REQUEST_TIMEOUT_MS)
      this.pending.set(requestId, {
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
          locations: msg.locations
        })
        break
      case 'session':
        this.update({ local: msg.local })
        break
      case 'status':
        this.update({ status: msg })
        break
      case 'ack':
      case 'preview': {
        const p = this.pending.get(msg.requestId)
        if (p) {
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
    for (const l of this.listeners) l()
  }
}
