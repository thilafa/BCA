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

  it('says how to enable the game telemetry on each build (community findings, T8)', () => {
    const body = HELP['flight.telemetry'].body
    // 4.10: the user environment variable, inherited from a fully restarted launcher
    expect(body).toContain('GRPC_CLIENT_SERVER_ENABLED=true')
    expect(body).toMatch(/RSI Launcher/)
    // 5.0: the USER.cfg line, and the unverified actions switch
    expect(body).toContain('server.game.telemetry.enabled = 1')
    expect(body).toContain('USER.cfg')
    expect(body).toContain('server.game.telemetry.trigger.actions.enabled = 1 (unverified)')
  })

  it('titles are uppercase', () => {
    for (const [id, e] of entries) expect(e.title, id).toBe(e.title.toUpperCase())
  })
})
