import css from '../../src/client/theme.css?raw'
import { describe, expect, it } from 'vitest'

// MC-R13: the Route screen on short and narrow viewports (Fire HD 10 with Silk bars ~1280×690, small
// tablets 960×600). jsdom does no layout: these check the rules; the browser check is the controller's.

/** the bodies of every `@media <query> { … }` block (brace-matched), joined */
function media(query: string): string {
  const head = `@media ${query} {`
  const bodies: string[] = []
  for (let start = css.indexOf(head); start >= 0; start = css.indexOf(head, start + 1)) {
    const open = css.indexOf('{', start)
    let depth = 0
    for (let i = open; i < css.length; i++) {
      if (css[i] === '{') depth++
      else if (css[i] === '}' && --depth === 0) {
        bodies.push(css.slice(open + 1, i))
        break
      }
    }
  }
  return bodies.join('\n')
}

/** the declarations of `selector { … }` in a block of rules, as a property map */
function rule(block: string, selector: string): Record<string, string> {
  // the selector starts a rule (a descendant selector ending in it does not count)
  const re = new RegExp(`(?:^|[},]|\\n)\\s*${selector.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&')}\\s*\\{([^}]*)\\}`)
  const body = re.exec(block)?.[1] ?? ''
  const out: Record<string, string> = {}
  for (const decl of body.replace(/\/\*[\s\S]*?\*\//g, '').split(';')) {
    const [prop, ...value] = decl.split(':')
    if (prop && value.length > 0) out[prop.trim()] = value.join(':').trim()
  }
  return out
}

const short = media('(max-height: 820px)')
const narrow = media('(max-width: 1100px)')
const narrowest = media('(max-width: 899px)')

describe('short viewports (max-height: 820px: the Fire HD 10 in full screen and with Silk bars)', () => {
  it('exist', () => expect(short).not.toBe(''))

  it('keep the NEXT STOP header on one row: the name ellipsizes, totals and buttons never shrink', () => {
    expect(rule(short, '.route-header')['flex-wrap']).toBe('nowrap')
    expect(rule(short, '.next-stop')).toMatchObject({ 'flex-wrap': 'nowrap', 'min-width': '0' })
    expect(rule(short, '.next-name')).toMatchObject({ 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis', 'min-width': '0' })
    for (const sel of ['.route-totals', '.stop-done', '.order-toggle']) expect(rule(short, sel).flex, sel).toBe('none')
    // short of room the PICK/DROP chips clip, not the name (960 px: the name had shrunk to nothing)
    expect(rule(short, '.next-name').flex).toBe('none')
    expect(rule(short, '.next-stop .chip-row')).toMatchObject({ 'min-width': '0', overflow: 'hidden', 'white-space': 'nowrap' })
  })

  it('give the map no height floor (the canvas fills the pane, the controls line up with it)', () => {
    expect(rule(short, '.map-canvas')['min-height']).toBe('0')
    expect(rule(short, '.stop-scroll')['min-height']).toBe('0')
  })

  it('make the hold timeline one slim strip: no heading, ~28 px bars with the percent inline, no index row', () => {
    expect(rule(short, '.hold-timeline > h2').display).toBe('none')
    expect(rule(short, '.hold-index').display).toBe('none')
    expect(parseFloat(rule(short, '.hold-track').height!)).toBeLessThanOrEqual(28)
    // the percent sits on the bar, not in a row of its own
    expect(rule(short, '.hold-bar').position).toBe('relative')
    expect(rule(short, '.hold-pct').position).toBe('absolute')
  })
})

describe('compact stop cards on short viewports: three or more in view, touch targets kept', () => {
  it('lay the card out as a grid: title and ▲/▼ on the first row, counts and contract chips on the second', () => {
    const card = rule(short, '.stop-card')
    expect(card.display).toBe('grid')
    expect(card['grid-template-areas']).toMatch(/"handle num title move"\s*"handle num meta contracts"/)
    // the body's title, counts and contracts are the card's own grid items
    expect(rule(short, '.stop-body').display).toBe('contents')
    for (const [sel, area] of [['.drag-handle', 'handle'], ['.stop-number', 'num'], ['.stop-title', 'title'], ['.stop-meta', 'meta'], ['.stop-contracts', 'contracts'], ['.stop-move', 'move']]) {
      expect(rule(short, sel!)['grid-area'], sel).toBe(area)
    }
  })

  it('put ▲ and ▼ side by side, each still a 56 px button', () => {
    expect(rule(short, '.stop-move')['flex-direction']).toBe('row')
    expect(rule(short, '.stop-move button')).toEqual({})
  })

  it('on a narrow list column the name takes the whole first row; ▲/▼ and the chips share the second, the counts the third', () => {
    const narrowShort = media('(max-height: 820px) and (max-width: 1100px)')
    expect(rule(narrowShort, '.stop-card')['grid-template-areas']).toMatch(/"handle num title title"\s*"handle num move contracts"\s*"handle num meta meta"/)
  })

  it('keep several contracts on one row: the first chip and a +N chip that opens the chooser (all chips, wrapped)', () => {
    expect(rule(css, '.stop-more').display).toBe('none')
    expect(rule(short, '.stop-more').display).toBe('inline-block')
    expect(rule(short, '.stop-contracts > .chip:not(:first-child):not(.stop-more)').display).toBe('none')
    expect(rule(short, '.stop-contracts.open > .chip:not(:first-child)').display).toBe('inline-block')
    expect(rule(short, '.stop-contracts')['flex-wrap']).toBe('nowrap')
    expect(rule(short, '.stop-contracts.open')['flex-wrap']).toBe('wrap')
  })

  it('ellipsize a long stop name instead of wrapping the title row', () => {
    expect(rule(short, '.stop-title')['flex-wrap']).toBe('nowrap')
    expect(rule(short, '.stop-name')).toMatchObject({ 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' })
  })
})

describe('narrow viewports (max-width: 1100px): no horizontal page scroll down to 900 px', () => {
  it('exist', () => expect(narrow).not.toBe(''))

  it('let the tabs and the status chips shrink, the ship name ellipsized', () => {
    expect(rule(narrow, '.tabs')['min-width']).toBe('0')
    expect(rule(narrow, '.chips')).toMatchObject({ flex: '0 1 auto', 'min-width': '0' })
    expect(rule(narrow, '.chip-ship')).toMatchObject({ 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' })
    expect(rule(narrow, '.chip-ship')['max-width']).toBeDefined()
  })

  it('give the stop list about 38 % and ellipsize the legend (its copy kept)', () => {
    expect(rule(narrow, '.route-body')['grid-template-columns']).toMatch(/38%/)
    expect(rule(narrow, '.map-legend')).toMatchObject({ 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' })
  })

  it('stack the map over the list below 900 px', () => {
    expect(rule(narrowest, '.route-body')['grid-template-columns']).toBe('minmax(0, 1fr)')
  })
})

describe('touch targets stay 56 px in the compact layouts', () => {
  it('no compact rule sets a height on a touch target', () => {
    for (const block of [short, narrow, narrowest]) {
      for (const sel of ['.touch-target', '.tab', '.stop-done', '.scan-btn', '.map-focus', '.map-controls button', '.drag-handle', '.stop-move', '.stop-contracts .chip', '.elevator-badge']) {
        const r = rule(block, sel)
        expect(r['min-height'], sel).toBeUndefined()
        expect(r.height, sel).toBeUndefined()
      }
    }
  })
})

describe("the zoom-level cards (I4, Polish 1 §6)", () => {
  it("take the stop card's other side, and a long card or list of places scrolls inside it", () => {
    expect(rule(css, ".map-target-anchor[data-side='left']").transform).toMatch(/-100%/)
    expect(rule(css, '.map-focus-places')).toMatchObject({ 'overflow-y': 'auto', 'touch-action': 'pan-y' })
    expect(rule(css, '.map-target-card')).toMatchObject({ 'overflow-y': 'auto', 'touch-action': 'pan-y' })
  })

  it('LOADING MAP… covers a canvas still compiling its shaders', () => {
    expect(rule(css, '.map-loading-over')).toMatchObject({ position: 'absolute', inset: '0' })
  })
})
