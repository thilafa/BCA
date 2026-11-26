import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as net from 'node:net'
import * as os from 'node:os'
import * as path from 'node:path'
import QRCode from 'qrcode'
import { WebSocketServer, type WebSocket } from 'ws'
import type { ReferenceData } from '../core/data/reference'
import type { Store } from '../core/model/store'
import type { ClientMsg, LogStatus, PublicSettings, ServerMsg, SettingsPatch } from '../shared/protocol'
import type { Settings } from './settings'

export interface ServerOptions {
  store: Store
  ref: ReferenceData
  settings: () => Settings
  staticDir: string
  onSettings: (patch: SettingsPatch) => Promise<void>
  onResync: () => void
  getLogStatus?: () => LogStatus
  /** Overrides settings().lan.port (tests use 0 for an ephemeral port). */
  port?: number
}

export interface ServerHandle {
  port: number
  close(): Promise<void>
  restart(): Promise<void>
  lanUrl(): string | null
  qrDataUrl(): Promise<string | null>
  broadcastStatus(): void
}

type Ack = Extract<ServerMsg, { type: 'ack' }>

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const MESSAGE_TYPES = ['command', 'batch', 'preview', 'undo', 'settings.update', 'log.resync']
const ACK_CACHE_SIZE = 1000
const MAX_PAYLOAD = 1024 * 1024

export function isAuthorized(remoteAddress: string | undefined, providedToken: string | null, token: string): boolean {
  if (remoteAddress && LOOPBACK.has(remoteAddress)) return true
  if (!providedToken || !token) return false
  const a = Buffer.from(providedToken)
  const b = Buffer.from(token)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8'
}

function firstPrivateIPv4(): string | null {
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue
      const [p, q] = a.address.split('.').map(Number)
      if (p === 10 || (p === 172 && q >= 16 && q <= 31) || (p === 192 && q === 168)) return a.address
    }
  }
  return null
}

const toPublic = (s: Settings): PublicSettings => ({
  logPath: s.logPath,
  channel: s.channel,
  costs: s.costs,
  lanEnabled: s.lan.enabled
})

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export async function startServer(opts: ServerOptions): Promise<ServerHandle> {
  const { store, ref } = opts
  const clients = new Set<WebSocket>()
  const acks = new Map<string, Ack>()
  let httpServer: http.Server | null = null
  let wss: WebSocketServer | null = null
  let boundPort = 0

  const authorized = (req: http.IncomingMessage): boolean => {
    const token = new URL(req.url ?? '/', 'http://localhost').searchParams.get('token')
    return isAuthorized(req.socket.remoteAddress, token, opts.settings().lan.token)
  }

  const send = (ws: WebSocket, msg: ServerMsg): void => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg))
  }
  const broadcast = (msg: ServerMsg): void => {
    const data = JSON.stringify(msg)
    for (const ws of clients) if (ws.readyState === ws.OPEN) ws.send(data)
  }
  const snapshot = (): ServerMsg => ({
    type: 'snapshot',
    state: store.state,
    plan: store.plan,
    settings: toPublic(opts.settings()),
    ships: ref.ships,
    locations: ref.locations
  })
  const lanUrl = (): string | null => {
    const { lan } = opts.settings()
    if (!lan.enabled) return null
    const ip = firstPrivateIPv4()
    return ip ? `http://${ip}:${boundPort}/?token=${lan.token}` : null
  }
  const statusMsg = (): ServerMsg => ({
    type: 'status',
    log: opts.getLogStatus?.() ?? { connected: false, path: null },
    lanUrl: lanUrl()
  })

  async function handle(ws: WebSocket, msg: ClientMsg): Promise<void> {
    const requestId = msg.requestId
    const cached = acks.get(requestId)
    if (cached) return send(ws, cached)
    const ack = (ok: boolean, error?: string): void => {
      const a: Ack = error === undefined ? { type: 'ack', requestId, ok } : { type: 'ack', requestId, ok, error }
      acks.set(requestId, a)
      if (acks.size > ACK_CACHE_SIZE) acks.delete(acks.keys().next().value as string)
      send(ws, a)
    }
    try {
      switch (msg.type) {
        case 'command':
        case 'batch': {
          const r = msg.type === 'command' ? store.dispatch(msg.command) : store.dispatchAll(msg.commands)
          return r.ok ? ack(true) : ack(false, r.error)
        }
        case 'preview': {
          const r = store.preview(msg.commands)
          if ('error' in r) return send(ws, { type: 'ack', requestId, ok: false, error: r.error })
          return send(ws, { type: 'preview', requestId, plan: r.plan, diff: r.diff })
        }
        case 'undo':
          return ack(store.undo())
        case 'settings.update':
          await opts.onSettings(msg.patch)
          ack(true)
          broadcast(snapshot())
          return
        case 'log.resync':
          opts.onResync()
          return ack(true)
      }
    } catch (e) {
      ack(false, errorText(e))
    }
  }

  function onMessage(ws: WebSocket, raw: string): void {
    let msg: unknown
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    const m = msg as { type?: unknown; requestId?: unknown } | null
    if (!m || typeof m !== 'object' || typeof m.requestId !== 'string') return
    if (typeof m.type !== 'string' || !MESSAGE_TYPES.includes(m.type)) {
      return send(ws, { type: 'ack', requestId: m.requestId, ok: false, error: `unknown message type: ${String(m.type)}` })
    }
    void handle(ws, msg as ClientMsg)
  }

  function serveStatic(req: http.IncomingMessage, res: http.ServerResponse): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end()
      return
    }
    let pathname: string
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname)
    } catch {
      res.writeHead(400).end()
      return
    }
    if (pathname.includes('\0')) {
      res.writeHead(400).end()
      return
    }
    const root = path.resolve(opts.staticDir)
    let file = path.resolve(root, '.' + pathname)
    if (file !== root && !file.startsWith(root + path.sep)) {
      res.writeHead(403).end()
      return
    }
    if (!path.extname(pathname)) file = path.join(root, 'index.html')
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404).end()
        return
      }
      res.writeHead(200, {
        'Content-Type': CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
        'Content-Length': st.size
      })
      if (req.method === 'HEAD') return void res.end()
      fs.createReadStream(file)
        .on('error', () => res.destroy())
        .pipe(res)
    })
  }

  async function listen(): Promise<void> {
    const { lan } = opts.settings()
    const server = http.createServer((req, res) => {
      if (!authorized(req)) {
        res.writeHead(401, { 'Content-Type': 'text/plain' }).end('Unauthorized')
        return
      }
      serveStatic(req, res)
    })
    const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD })
    server.on('upgrade', (req, socket, head) => {
      const pathname = new URL(req.url ?? '/', 'http://localhost').pathname
      if (pathname !== '/ws') {
        socket.destroy()
        return
      }
      sockets.handleUpgrade(req, socket, head, (ws) => {
        if (!authorized(req)) {
          ws.close(4401, 'Unauthorized')
          return
        }
        clients.add(ws)
        ws.on('close', () => clients.delete(ws))
        ws.on('error', () => clients.delete(ws))
        ws.on('message', (data) => onMessage(ws, data.toString()))
        send(ws, snapshot())
        send(ws, statusMsg())
      })
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(opts.port ?? lan.port, lan.enabled ? '0.0.0.0' : '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
    boundPort = (server.address() as net.AddressInfo).port
    httpServer = server
    wss = sockets
  }

  async function shutdown(): Promise<void> {
    const server = httpServer
    const sockets = wss
    httpServer = null
    wss = null
    if (!server) return
    for (const ws of clients) ws.terminate()
    clients.clear()
    sockets?.close()
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }

  let unsubscribe: (() => void) | null = store.subscribe(() => broadcast(snapshot()))
  try {
    await listen()
  } catch (e) {
    unsubscribe()
    throw e
  }

  return {
    get port() {
      return boundPort
    },
    async close() {
      unsubscribe?.()
      unsubscribe = null
      await shutdown()
    },
    async restart() {
      await shutdown()
      await listen()
    },
    lanUrl,
    async qrDataUrl() {
      const url = lanUrl()
      return url ? QRCode.toDataURL(url) : null
    },
    broadcastStatus: () => broadcast(statusMsg())
  }
}
