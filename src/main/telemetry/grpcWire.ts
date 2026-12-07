import type http2 from 'node:http2'

// The gRPC wire details shared by the stream (grpcStream.ts) and the unary call (grpcUnary.ts):
// length-prefixed message framing, and the grpc-status carried in headers or trailers.

/** a declared message length above this ends the call: the peer is not the game */
export const MAX_MESSAGE_BYTES = 4 * 1024 * 1024

/** `payload` as one gRPC message: compressed flag 0, big-endian length, bytes */
export function frameMessage(payload: Uint8Array): Buffer {
  const prefix = Buffer.alloc(5)
  prefix.writeUInt32BE(payload.length, 1)
  return payload.length === 0 ? prefix : Buffer.concat([prefix, payload])
}

/** The grpc-status header or trailer as a number, or null when absent or unreadable. */
export function statusOf(headers: http2.IncomingHttpHeaders): number | null {
  const raw = headers['grpc-status']
  const value = Array.isArray(raw) ? raw[0] : raw
  return value === undefined || value === '' || Number.isNaN(Number(value)) ? null : Number(value)
}

/**
 * Splits a byte stream into gRPC messages. Each call to push() returns the complete messages so far; a compressed
 * flag or a length above MAX_MESSAGE_BYTES returns null, after which the framer is spent and nothing more is read.
 */
export class MessageFramer {
  private pending: Buffer = Buffer.alloc(0)
  private bad = false

  push(chunk: Buffer): Buffer[] | null {
    if (this.bad) return null
    this.pending = this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk])
    const messages: Buffer[] = []
    while (this.pending.length >= 5) {
      const length = this.pending.readUInt32BE(1)
      if (this.pending[0] !== 0 || length > MAX_MESSAGE_BYTES) {
        this.bad = true
        return null
      }
      if (this.pending.length < 5 + length) break
      messages.push(this.pending.subarray(5, 5 + length))
      this.pending = this.pending.subarray(5 + length)
    }
    return messages
  }

  /** bytes of an unfinished message are waiting: the stream ended mid-frame */
  get partial(): boolean {
    return this.pending.length > 0
  }
}
