import http2 from 'node:http2'
import net from 'node:net'
import { requestHeaders } from './grpcStream'
import { frameMessage, MessageFramer, statusOf } from './grpcWire'

const DEFAULT_TIMEOUT_MS = 2_000
const GRPC_UNIMPLEMENTED = 12
const GRPC_UNAUTHENTICATED = 16

export type GrpcUnaryError = 'refused' | 'timeout' | 'unimplemented' | 'unauthenticated' | 'protocol'

export type GrpcUnaryResult = { ok: true; response: Uint8Array } | { ok: false; error: GrpcUnaryError; message: string }

/**
 * One unary gRPC call to 127.0.0.1:<port> over cleartext HTTP/2 (prior knowledge). Never throws.
 * `refused`: the connection was refused, reset or closed before an answer. `timeout`: no answer within `timeoutMs`.
 * `unimplemented`: grpc-status 12 (the game has no such RPC). `unauthenticated`: grpc-status 16 (the passphrase is
 * missing or wrong). `protocol`: anything else that is not
 * exactly one complete gRPC message with an explicit grpc-status 0 (another status or none, a non-gRPC answer, a bad
 * or truncated frame, no message or several).
 */
export function callGrpcUnary(opts: { port: number; path: string; request: Uint8Array; timeoutMs?: number; authorization?: string | null }): Promise<GrpcUnaryResult> {
  return new Promise((resolve) => {
    let over = false
    let gotHeaders = false
    let status: number | null = null
    const messages: Buffer[] = []
    const framer = new MessageFramer()

    // The socket is made here so it can be destroyed directly (a session's own socket is off limits).
    const socket = net.connect(opts.port, '127.0.0.1')
    socket.on('error', () => undefined) // the session reports it
    const session = http2.connect(`http://127.0.0.1:${opts.port}`, { createConnection: () => socket })
    const finish = (result: GrpcUnaryResult): void => {
      if (over) return
      over = true
      clearTimeout(timer)
      session.destroy()
      socket.destroy()
      resolve(result)
    }
    const fail = (error: GrpcUnaryError, message: string): void => finish({ ok: false, error, message })
    const timer = setTimeout(() => fail('timeout', `no answer within ${opts.timeoutMs ?? DEFAULT_TIMEOUT_MS} ms`), opts.timeoutMs ?? DEFAULT_TIMEOUT_MS)

    const failOnError = (err: NodeJS.ErrnoException): void => {
      if (err.code === 'ERR_HTTP2_ERROR') return fail('protocol', 'the peer does not speak HTTP/2')
      fail('refused', gotHeaders ? 'the connection ended before the answer was complete' : 'the connection was refused')
    }
    session.on('error', failOnError)
    session.on('close', () => fail('refused', gotHeaders ? 'the connection closed before the answer was complete' : 'the connection was refused'))

    const req = session.request(requestHeaders(opts.path, opts.authorization ?? null))
    req.on('error', failOnError)
    req.end(frameMessage(opts.request))

    req.on('response', (headers) => {
      if (over) return
      gotHeaders = true
      const type = headers['content-type']
      if (headers[':status'] !== 200 || typeof type !== 'string' || !type.startsWith('application/grpc')) {
        fail('protocol', `not a gRPC answer (HTTP ${String(headers[':status'])}, ${String(type)})`)
        return
      }
      status = statusOf(headers) // a trailers-only response carries it here
    })
    req.on('trailers', (trailers) => {
      status = statusOf(trailers) ?? status
    })
    req.on('data', (chunk: Buffer) => {
      if (over) return
      const got = framer.push(chunk)
      if (got === null) return fail('protocol', 'a message that is compressed or too long')
      messages.push(...got)
    })
    const complete = (): void => {
      if (over) return
      if (!gotHeaders) return fail('refused', 'the connection closed before any answer')
      if (status === GRPC_UNIMPLEMENTED) return fail('unimplemented', 'the game has no such RPC')
      if (status === GRPC_UNAUTHENTICATED) return fail('unauthenticated', 'the passphrase is missing or wrong')
      if (status === null) return fail('protocol', 'no grpc-status in the answer')
      if (status !== 0) return fail('protocol', `grpc-status ${status}`)
      if (framer.partial) return fail('protocol', 'the answer ends inside a message')
      if (messages.length !== 1) return fail('protocol', `${messages.length} messages in the answer`)
      finish({ ok: true, response: Uint8Array.from(messages[0]!) })
    }
    req.on('end', complete)
    req.on('close', complete)
  })
}
