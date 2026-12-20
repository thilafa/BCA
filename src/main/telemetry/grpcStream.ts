import http2 from 'node:http2'
import net from 'node:net'
import { frameMessage, MessageFramer, statusOf } from './grpcWire'

export { MAX_MESSAGE_BYTES } from './grpcWire'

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

/** The request headers of a call; `authorization` (the passphrase, `Bearer …`) is sent only when there is one. */
export function requestHeaders(path: string, authorization: string | null): http2.OutgoingHttpHeaders {
  const headers: http2.OutgoingHttpHeaders = { ':method': 'POST', ':path': path, 'content-type': 'application/grpc', te: 'trailers' }
  if (authorization === null) return headers
  // never indexed by HPACK, so the passphrase does not linger in the connection's header table
  return Object.assign(headers, { authorization, [http2.sensitiveHeaders]: ['authorization'] })
}

/**
 * One server-streaming gRPC call to 127.0.0.1:<port> with an empty request, over cleartext HTTP/2 (prior knowledge),
 * carrying the passphrase when there is one.
 * The connect timeout only runs until the response headers arrive; an open stream has no deadline.
 * close() destroys the session and its socket: nothing reconnects, and no handler is called afterwards.
 */
export function openGrpcStream(
  port: number,
  path: string,
  handlers: GrpcStreamHandlers,
  opts: { connectTimeoutMs?: number; authorization?: string | null } = {}
): { close(): void } {
  let over = false
  let gotHeaders = false
  let trailerStatus: number | null = null
  const framer = new MessageFramer()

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

  const req = session.request(requestHeaders(path, opts.authorization ?? null))
  req.on('error', endOnError)
  req.end(frameMessage(new Uint8Array(0)))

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
    const messages = framer.push(chunk)
    if (messages === null) return end({ kind: 'bad-message' })
    for (const message of messages) {
      if (over) return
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
