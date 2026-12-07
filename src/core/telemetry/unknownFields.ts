import type protobuf from 'protobufjs'
import { Type } from 'protobufjs'

/** Reads a varint at `pos`; returns its value and the next position, or null when the bytes run out. */
function readVarint(bytes: Uint8Array, pos: number, end: number): { value: number; next: number } | null {
  let value = 0
  let scale = 1
  for (let i = 0; i < 10; i++) {
    if (pos >= end) return null
    const b = bytes[pos++]
    value += (b & 0x7f) * scale
    if ((b & 0x80) === 0) return { value, next: pos }
    scale *= 128
  }
  return null
}

function walk(bytes: Uint8Array, start: number, end: number, type: protobuf.Type, found: Set<string>): void {
  let pos = start
  while (pos < end) {
    const tag = readVarint(bytes, pos, end)
    if (!tag) return
    pos = tag.next
    const number = Math.floor(tag.value / 8)
    const wire = tag.value % 8
    const field = type.fieldsById[number]
    if (!field) found.add(type.name)
    if (wire === 0) {
      const v = readVarint(bytes, pos, end)
      if (!v) return
      pos = v.next
    } else if (wire === 1) {
      pos += 8
    } else if (wire === 5) {
      pos += 4
    } else if (wire === 2) {
      const len = readVarint(bytes, pos, end)
      if (!len) return
      pos = len.next
      if (pos + len.value > end) return
      if (field) {
        const resolved = field.resolve().resolvedType
        if (resolved instanceof Type) walk(bytes, pos, pos + len.value, resolved, found)
      }
      pos += len.value
    } else {
      return
    }
    if (pos > end) return
  }
}

/**
 * Names (without package) of the message types in `bytes` that carry a field number their schema type does not
 * declare, found through the known message-typed fields. Sorted and distinct. Malformed or truncated input stops
 * the scan quietly.
 */
export function unknownMessages(bytes: Uint8Array, type: protobuf.Type): string[] {
  const found = new Set<string>()
  walk(bytes, 0, bytes.length, type, found)
  return [...found].sort()
}
