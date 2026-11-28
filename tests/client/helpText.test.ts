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

  it('titles are uppercase', () => {
    for (const [id, e] of entries) expect(e.title, id).toBe(e.title.toUpperCase())
  })
})
