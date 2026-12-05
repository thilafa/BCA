import http2 from 'node:http2'
import net from 'node:net'

/**
 * How a stream ended. `refused` covers a refused or reset connection, a close before any header and a missed connect
 * timeout. A protocol error before any header (a listener that does not speak HTTP/2) is `not-grpc`.
 */
export interface GrpcEnd {
  kind: 'refused' | 'ended' | 'status' | 'not-grpc' | 'bad-message'
  /** the grpc-status of a 'status' end (never 0: a clean end is 'ended') */
  grpcStatus?: number
}

export interface GrpcStreamHandlers {
  onMessage(bytes: Uint8Array): void
  /** called exactly once, unless close() came first */
  onEnd(result: GrpcEnd): void
}

const DEFAULT_CONNECT_TIMEOUT_MS = 2_000
/** a declared message length above this ends the stream: the peer is not the game */
export const MAX_MESSAGE_BYTES = 4 * 1024 * 1024
const EMPTY_MESSAGE = Buffer.alloc(5) // compressed flag 0, length 0

/**
 * One server-streaming gRPC call to 127.0.0.1:<port> with an empty request, over cleartext HTTP/2 (prior knowledge).
 * The connect timeout only runs until the response headers arrive; an open stream has no deadline.
 * close() destroys the session and its socket: nothing reconnects, and no handler is called afterwards.
 */
export function openGrpcStream(
  port: number,
  path: string,
  handlers: GrpcStreamHandlers,
  opts: { connectTimeoutMs?: number } = {}
): { close(): void } {
  let over = false
  let gotHeaders = false
  let trailerStatus: number | null = null
  let pending: Buffer = Buffer.alloc(0)

  // The socket is made here so close() can destroy it directly (a session's own socket is off limits).
  const socket = net.connect(port, '127.0.0.1')
  socket.on('error', () => undefined) // the session reports it
  const session = http2.connect(`http://127.0.0.1:${port}`, { createConnection: () => socket })
  const destroy = (): void => {
    clearTimeout(timer)
    session.destroy()
    socket.destroy()
  }
  const end = (result: GrpcEnd): void => {
    if (over) return
    over = true
    destroy()
    handlers.onEnd(result)
  }
  const timer = setTimeout(() => end({ kind: 'refused' }), opts.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS)
  // Before any header: a protocol error means the peer is not an HTTP/2 server; anything else is a refused connection.
  const endOnError = (err: NodeJS.ErrnoException): void => {
    if (gotHeaders) return end({ kind: 'ended' })
    end({ kind: err.code === 'ERR_HTTP2_ERROR' ? 'not-grpc' : 'refused' })
  }
  session.on('error', endOnError)
  session.on('close', () => end({ kind: gotHeaders ? 'ended' : 'refused' }))

  const req = session.request({ ':method': 'POST', ':path': path, 'content-type': 'application/grpc', te: 'trailers' })
  req.on('error', endOnError)
  req.write(EMPTY_MESSAGE)
  req.end()

  const statusOf = (headers: http2.IncomingHttpHeaders): number | null => {
    const raw = headers['grpc-status']
    const value = Array.isArray(raw) ? raw[0] : raw
    return value === undefined || value === '' || Number.isNaN(Number(value)) ? null : Number(value)
  }
  const finishWithStatus = (): void => {
    if (!gotHeaders) return end({ kind: 'refused' })
    end(trailerStatus !== null && trailerStatus !== 0 ? { kind: 'status', grpcStatus: trailerStatus } : { kind: 'ended' })
  }

  req.on('response', (headers) => {
    if (over) return
    gotHeaders = true
    clearTimeout(timer)
    const type = headers['content-type']
    if (headers[':status'] !== 200 || typeof type !== 'string' || !type.startsWith('application/grpc')) {
      end({ kind: 'not-grpc' })
      return
    }
    trailerStatus = statusOf(headers) // a trailers-only response carries it here
  })
  req.on('trailers', (trailers) => {
    trailerStatus = statusOf(trailers) ?? trailerStatus
  })
  req.on('data', (chunk: Buffer) => {
    if (over) return
    pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk])
    while (pending.length >= 5 && !over) {
      if (pending[0] !== 0) {
        end({ kind: 'bad-message' })
        return
      }
      const length = pending.readUInt32BE(1)
      if (length > MAX_MESSAGE_BYTES) {
        end({ kind: 'bad-message' })
        return
      }
      if (pending.length < 5 + length) return
      const message = pending.subarray(5, 5 + length)
      pending = pending.subarray(5 + length)
      handlers.onMessage(message)
    }
  })
  req.on('end', finishWithStatus)
  req.on('close', finishWithStatus)

  return {
    close() {
      over = true
      destroy()
    }
  }
}
