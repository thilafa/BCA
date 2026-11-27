import css from '../../src/client/theme.css?raw'
import { describe, expect, it } from 'vitest'

// Polish 3 fix round 1 (I3): cyan means an action or the next stop. The map's START badge and the STOP DONE panel's
// GAME LOG scope label are neither: they read in neutral light steel/white with a thin outline, by shape and text.

/** every declaration block of rules whose selector list includes exactly `selector` */
function blocks(selector: string): string {
  const out: string[] = []
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const re = /([^{}]+)\{([^}]*)\}/g
  for (let m = re.exec(rules); m; m = re.exec(rules)) {
    if (m[1]!.split(',').some((s) => s.trim() === selector)) out.push(m[2]!)
  }
  return out.join('\n')
}

describe('accents of the START badge and the GAME LOG scope label', () => {
  it.each(['.map-start-badge', '.map-start-badge::after', '.stop-done-scope'])('%s uses no cyan', (selector) => {
    const body = blocks(selector)
    expect(body, selector).not.toBe('')
    expect(body).not.toMatch(/--cyan/)
  })

  it('the START badge is neutral text on the background with a thin outline; its caret matches', () => {
    const badge = blocks('.map-start-badge')
    expect(badge).toMatch(/color:\s*var\(--text\)/)
    expect(badge).toMatch(/border:\s*1px solid var\(--text\)/)
    expect(badge).toMatch(/background:\s*var\(--bg\)/)
    expect(blocks('.map-start-badge::after')).toMatch(/border-top-color:\s*var\(--text\)/)
  })

  it('the GAME LOG scope label is plain text', () => {
    expect(blocks('.stop-done-scope')).toMatch(/color:\s*var\(--text\)/)
  })
})
