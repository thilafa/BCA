import { describe, expect, it } from 'vitest'
import type { TelemetryFrame } from '@shared/telemetry'
import { createLiveFrame } from '../../src/main/telemetry/liveFrame'

const tf = (actor: TelemetryFrame['actor'] = null): TelemetryFrame => ({ ship: null, actor, changed: [] })

describe('createLiveFrame', () => {
  it('serves nothing before any frame or while not live', () => {
    const l = createLiveFrame()
    expect(l.current()).toBeNull()
    l.frame(tf())
    expect(l.current()).toBeNull()
  })

  it('serves a frame while connected or schema-mismatch, without the changed list', () => {
    const l = createLiveFrame()
    l.status('connected')
    l.frame(tf())
    expect(l.current()).toEqual({ ship: null, actor: null })
    l.status('schema-mismatch')
    expect(l.current()).toEqual({ ship: null, actor: null })
  })

  it('never serves a frame from before a drop after the stream is back', () => {
    const l = createLiveFrame()
    l.status('connected')
    const a = tf({ locomotion: 'seated' } as never)
    l.frame(a)
    expect(l.current()).not.toBeNull()
    l.status('waiting')
    expect(l.current()).toBeNull()
    l.status('connected') // published before the first new frame
    expect(l.current()).toBeNull()
    const b = tf({ locomotion: 'onFoot' } as never)
    l.frame(b)
    expect(l.current()).toEqual({ ship: null, actor: b.actor })
  })

  it('an error or stop clears the frame too', () => {
    for (const s of ['error', 'off'] as const) {
      const l = createLiveFrame()
      l.status('connected')
      l.frame(tf())
      l.status(s)
      l.status('connected')
      expect(l.current()).toBeNull()
    }
  })
})
