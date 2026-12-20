import { describe, expect, it } from 'vitest'
import { HELP } from '../../src/client/help/helpText'

const entries = Object.entries(HELP)

describe('HELP catalog', () => {
  it('every entry has a title and body', () => {
    expect(entries.length).toBeGreaterThan(0)
    for (const [id, e] of entries) {
      expect(e.title.trim(), id).not.toBe('')
      expect(e.body.trim(), id).not.toBe('')
      if (e.meta !== undefined) expect(e.meta.trim(), id).not.toBe('')
    }
  })

  it('no body is longer than 260 characters', () => {
    for (const [id, e] of entries) expect(e.body.length, id).toBeLessThanOrEqual(260)
  })

  it('explains auto-scan and the capture sound (spec 2026-11-29 §3.3)', () => {
    expect(HELP['capture.autoScan']).toEqual({
      title: 'AUTO-SCAN ON CONTRACT ACCEPT',
      body:
        'When the game log shows you accepted a hauling contract, BCA scans the contract screen by itself. It needs ' +
        'CALIBRATE. With CLAUDE or OPENAI, each scan is a paid read.',
      meta: 'THIS PC ONLY'
    })
    expect(HELP['capture.sound']).toEqual({
      title: 'CAPTURE SOUND',
      body: 'Plays a camera-shutter sound on this PC each time BCA takes a capture, so you know it worked while the game is in front.',
      meta: 'THIS PC ONLY'
    })
  })

  it('says how to enable the game telemetry in the game options (Star Citizen SDK)', () => {
    const body = HELP['flight.telemetry'].body
    expect(body).toContain('Options › Comms, FOIP, VR & Head Tracking')
    expect(body).toContain('Game Telemetry to Yes')
    expect(body).toContain('Game Telemetry Actions')
    expect(HELP['flight.passphrase'].body).toContain('game profile')
    expect(HELP['flight.lanTelemetry'].body).toContain('HTTPS only')
  })

  it('titles are uppercase', () => {
    for (const [id, e] of entries) expect(e.title, id).toBe(e.title.toUpperCase())
  })
})
