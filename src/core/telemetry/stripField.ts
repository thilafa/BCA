import type protobuf from 'protobufjs'
import { Type } from 'protobufjs'

function readVarint(bytes: Uint8Array, pos: number): { value: number; next: number } {
  let value = 0
  let scale = 1
  for (let i = 0; i < 10; i++) {
    if (pos >= bytes.length) break
    const b = bytes[pos++]
    value += (b & 0x7f) * scale
    if ((b & 0x80) === 0) return { value, next: pos }
    scale *= 128
  }
  throw new Error('MALFORMED FRAME')
}

function varint(value: number): number[] {
  const out: number[] = []
  let v = value
  while (v >= 128) {
    out.push((v % 128) | 0x80)
    v = Math.floor(v / 128)
  }
  out.push(v)
  return out
}

function concat(parts: ArrayLike<number>[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/**
 * The same wire bytes with every occurrence of the field at `path` (field names from `type` down) removed, every
 * enclosing length rewritten. Everything else is kept byte for byte, unknown fields included, which decoding and
 * re-encoding would drop. Throws on bytes that are not well-formed protobuf.
 */
export function stripField(bytes: Uint8Array, type: protobuf.Type, path: readonly string[]): Uint8Array {
  const field = type.fields[path[0]]
  if (!field) throw new Error(`no field ${path[0]} in ${type.name}`)
  const inner = path.length > 1 ? field.resolve().resolvedType : null
  if (path.length > 1 && !(inner instanceof Type)) throw new Error(`${path[0]} is not a message`)
  const parts: ArrayLike<number>[] = []
  let pos = 0
  while (pos < bytes.length) {
    const entry = pos
    const tag = readVarint(bytes, pos)
    pos = tag.next
    const wire = tag.value % 8
    const ours = Math.floor(tag.value / 8) === field.id
    if (wire === 0) pos = readVarint(bytes, pos).next
    else if (wire === 1) pos += 8
    else if (wire === 5) pos += 4
    else if (wire === 2) {
      const len = readVarint(bytes, pos)
      pos = len.next + len.value
      if (pos > bytes.length) throw new Error('MALFORMED FRAME')
      if (ours && inner instanceof Type) {
        const body = stripField(bytes.subarray(len.next, pos), inner, path.slice(1))
        parts.push(bytes.subarray(entry, tag.next), varint(body.length), body)
        continue
      }
    } else throw new Error('MALFORMED FRAME')
    if (pos > bytes.length) throw new Error('MALFORMED FRAME')
    if (ours && path.length === 1) continue
    parts.push(bytes.subarray(entry, pos))
  }
  return concat(parts)
}
